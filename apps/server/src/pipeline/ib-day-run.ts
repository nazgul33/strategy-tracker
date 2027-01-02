import { prevTradingDay, type ISODate } from '@st/calendar'
import { formatUsd } from '@st/core/money'
import { langOf, t } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { logRow } from '../domain/ib/day-log'
import { dayStateOf } from '../domain/ib/day-plan'
import { expectedSplitNow } from '../domain/ib/expected-split'
import { fixDayLocked } from '../domain/ib/fix-day'
import { ibNowOf } from '../domain/ib/order-day'
import { askAgainUntil } from '../domain/ib/session-close'
import type { IbRunRow } from '../domain/ib/repo-types'
import type { IbSplitBlock } from '../domain/ib/split-block'
import { closeOn, closesMissing } from '../domain/ib/split-check'
import { withRunLock } from '../domain/run-lock'
import { pauseDepsOf } from '../domain/split-pause-types'
import { broadcastNotice } from '../wire/broadcast'
import { cancelAgain } from '../wire/ib-day-cancel'
import { sendIbOrdersFrom } from '../wire/ib-orders'
import { openRunEvent } from '../wire/split-events'
import { fetchCloseOutcome, type CloseOutcome } from './close'
import type { DayDeps } from './day'
import { pausedDay, sendAgain } from './ib-day-paused'
import { skippedDay, type IbOutcome } from './ib-day-skip'
import { forgetNotice, noticeOnce } from './ib-morning-state'
import { notifyDay } from './notify'

/**
 * `late`: a `retry` or `final` pass, where the `missing` trigger of the split check counts; `splitPending`: the pass-start request reported a
 * split of the run's ticker that could not be recorded; `retried`: the run was planned once more in this pass already; `asked`: the pass's
 * own last-close requests by normalized ticker (`askedClose`).
 */
export interface Pass { late: boolean; splitPending: boolean; retried?: boolean; asked?: Map<string, Promise<CloseOutcome>> }

/** A run's own last-close request, made once per ticker in a pass: the runs after the first on a ticker read its outcome. */
function askedClose(deps: DayDeps, pass: Pass, ticker: string, today: ISODate): Promise<CloseOutcome> {
  const key = normTicker(ticker)
  const known = pass.asked?.get(key)
  if (known) return known
  const outcome = fetchCloseOutcome(deps, key, today)
  pass.asked?.set(key, outcome)
  return outcome
}

export async function processRun(deps: DayDeps, run: IbRunRow, today: ISODate, pass: Pass): Promise<IbOutcome> {
  try {
    return await planRun(deps, run, today, pass)
  } catch (e) {
    console.error('ib morning run failed:', { runId: run.id, ticker: run.ticker }, String(e))
    if (noticeOnce(deps.repos, `run-error|${run.id}|${today}`, today)) {
      await notifyDay(deps, run.id, t('ib-warn-run-error', langOf(deps.digestLang), { id: run.id, ticker: run.ticker }), 'run-error')
    }
    return 'failed'
  }
}

/**
 * Once a day: a run a split stops that is not paused gets no orders, and hears why and what to enter. A message no chat got is sent again,
 * with no second Alerts row.
 */
async function tellNoOrders(deps: DayDeps, run: IbRunRow, today: ISODate, block: IbSplitBlock | null): Promise<void> {
  const key = `split-open|${run.id}|${today}`
  if (!noticeOnce(deps.repos, key, today)) return
  const lang = langOf(deps.digestLang)
  const named = { name: run.name, ticker: run.ticker, date: today }
  const until = askAgainUntil(today, ibNowOf(deps).now.time)
  const next = until === null ? t('ib-old-price-no-more', lang) : t('ib-old-price-again', lang, { until })
  const text = block?.kind === 'jump' || block?.kind === 'price-old-terms'
    ? t(block.kind === 'jump' ? 'ib-no-orders-jump' : 'ib-no-orders-old-price', lang, { ...named, before: formatUsd(block.lastClose), after: formatUsd(block.price), next })
    : t('ib-no-orders-split', lang, named)
  const rowKey = `split-open-row|${run.id}|${today}`
  const record = noticeOnce(deps.repos, rowKey, today)
  const { recorded, delivered } = await broadcastNotice({
    allowedChatIds: deps.allowedChatIds, send: deps.send,
    notificationRepo: record ? deps.repos.notificationRepo : { insert: async () => {} },
  }, run.id, text, { kind: 'ib-split-open' })
  if (recorded === 0) forgetNotice(deps.repos, rowKey)
  // The figure he was just told, for the list that comes later to name.
  if (block?.kind === 'price-old-terms' && (recorded > 0 || delivered > 0)) {
    await withRunLock(run.id, async () => {
      await deps.repos.ibDayNoticeRepo.remove(run.id, today, 'old-price')
      await deps.repos.ibDayNoticeRepo.put(run.id, today, 'old-price', block.price)
    })
  }
  // With no chat allowed the web feed is where he reads it.
  if (delivered === 0 && (deps.allowedChatIds.length > 0 || recorded === 0)) forgetNotice(deps.repos, key)
}

async function planRun(deps: DayDeps, listed: IbRunRow, today: ISODate, pass: Pass): Promise<IbOutcome> {
  const { splitPending } = pass
  const { repos } = deps
  // A run that was blocked when the pass looked and is not any more under the skip's lock is planned once more in this pass; the second
  // time `skippedDay` writes the skip from the plan it reads, or counts the run `failed` for the next pass.
  const afterWaiting = async (outcome: IbOutcome | 'replan'): Promise<IbOutcome> =>
    outcome === 'replan' ? planRun(deps, listed, today, { ...pass, retried: true }) : outcome
  // Before anything else, for a paused run too: a cancelled day is owed its cancel message until a chat has it, and gets no orders unless
  // it may be fixed again: then it is planned like one with nothing fixed.
  const state = await dayStateOf(repos, listed.id, today, ibNowOf(deps).now.time)
  if (state.cancelled) {
    const told = await cancelAgain(pauseDepsOf(deps), listed, today)
    if (state.again !== 'yes') return told
  } else if (state.close) return sendAgain(deps, listed, today)
  if (listed.status === 'paused') return pausedDay(deps, listed.id, today)
  // The stored prices are on the old basis until the split is recorded: `skippedDay` ensures the cycle, may insert a hold and logs a `skipped` row; no orders are planned for the run.
  if (splitPending) return afterWaiting(await skippedDay(deps, listed.id, today, 'split-pending', pass.retried))
  // A split the calendar lists and nothing has answered: the books are in pre-split shares, so no run on it is planned, whatever its closes.
  if (await expectedSplitNow(listed, repos, today)) return afterWaiting(await skippedDay(deps, listed.id, today, 'split-expected', pass.retried))

  const prev = prevTradingDay(today)
  const prev2 = prevTradingDay(prev)
  let closes = await repos.priceHistoryRepo.listForTicker(listed.ticker)
  if (closeOn(closes, prev) === null) {
    // A split its own request reports and the recorder cannot record is a pending split, not a missing close.
    if ((await askedClose(deps, pass, listed.ticker, today)).splitsPending) return afterWaiting(await skippedDay(deps, listed.id, today, 'split-pending', pass.retried))
    closes = await repos.priceHistoryRepo.listForTicker(listed.ticker)
  }
  const lastClose = closeOn(closes, prev)

  const corrections = await repos.ibCorrectionRepo.listForRun(listed.id)
  if (closesMissing({ closes, corrections, prev, prev2, late: pass.late })) {
    // Only this run's check finds missing closes, so it opens the event itself: a stronger finding of the split, or an earlier answer, decides.
    await openRunEvent(pauseDepsOf(deps), { ...listed, strategy: 'ib' }, {
      effectiveOn: prev, found: 'missing', numerator: null, denominator: null, recorded: false, source: 'prices', seen: null,
    })
    if ((await repos.ibRunRepo.get(listed.id))?.status === 'paused') return pausedDay(deps, listed.id, today)
  }
  if (lastClose === null) return afterWaiting(await skippedDay(deps, listed.id, today, 'no-data', pass.retried))

  // Inside a pass only the jump look before the loop stores the day's price (a price of today, else the day's newest finished pre-market or
  // regular candle); the loop only reads it, and with none stored the day is skipped `no-price`. A price that appears meanwhile is stored by the
  // next pass's look, and that pass sends the run's orders.
  // The stored row is read under the run lock, right before the plan: a price stored meanwhile by the waiting orders' sender is in the plan.
  const step = await withRunLock(listed.id, async () => {
    // One read: the text and the button labels sent after the lock and the send turn are in the language of this read.
    const fixed = await fixDayLocked(listed.id, today, () => langOf(deps.digestLang), { repos, ...ibNowOf(deps) })
    if (fixed.outcome === 'fixed') return { outcome: 'sent' as const, fixed }
    if (fixed.outcome === 'split-open') return { outcome: 'split-open' as const, block: null }
    if (fixed.outcome !== 'blocked') return null
    const { run, cycle, plan } = fixed
    if (plan.blocked === 'paused') {
      if (!(await repos.ibDayLogRepo.latestForDate(run.id, today, ['paused']))) await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
      return { outcome: 'paused' as const }
    }
    // The pass's split steps pause a run a jump blocks: one still here is a pause that could not be written, or a jump no event will stand for.
    // A price that does not fit a split the run counts pauses nothing: he is told, and the day waits for him.
    if (plan.blocked === 'split-jump' || plan.blocked === 'price-old-terms') return { outcome: 'split-open' as const, block: plan.splitBlock }
    // A marked day that may not be fixed again answers `cancelled` before it is planned.
    if (plan.blocked === 'cancelled') return null
    // A `blocked` answer always names its block.
    const blocked = plan.blocked!
    return { outcome: 'skipped' as const, reason: blocked === 'no-close' ? ('no-data' as const) : blocked }
  })
  if (!step) return 'nothing'
  if (step.outcome === 'sent') {
    const { fixed } = step
    try {
      await sendIbOrdersFrom(repos.ibDayLogRepo, fixed.run.id, fixed, () => ({
        deps: { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }, plan: fixed.plan, lang: fixed.lang,
      }))
    } finally {
      fixed.turn.done()
    }
    return 'sent'
  }
  if (step.outcome === 'paused') return 'paused'
  if (step.outcome === 'split-open') {
    console.error('ib morning: a split stops the run and it is not paused, no orders:', { runId: listed.id, ticker: listed.ticker })
    await tellNoOrders(deps, listed, today, step.block)
    return 'failed'
  }
  return afterWaiting(await skippedDay(deps, listed.id, today, step.reason, pass.retried))
}
