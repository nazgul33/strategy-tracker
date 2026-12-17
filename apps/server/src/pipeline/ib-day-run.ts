import { prevTradingDay, type ISODate } from '@st/calendar'
import { renderIbOrders, renderIbSplitHold } from '@st/telegram/ib'
import { langOf, t } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { bookedTakeProfitShares, epochSeconds, logRow, ordersViewOf } from '../domain/ib/day-log'
import { expectedSplitNow } from '../domain/ib/expected-split'
import type { IbHoldEvidence, IbRunRow } from '../domain/ib/repo-types'
import { provisionalOnly } from '../domain/ib/delivery'
import { readDay } from '../domain/ib/plan-input'
import { planFor } from '../domain/ib/view'
import { guardPending, liftDayHold } from '../domain/ib/resend'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { closeOn, splitSuspected } from '../domain/ib/split-check'
import { splitBlockFor } from '../domain/ib/split-block'
import { pauseForSplit } from '../domain/ib/split-hold'
import { withRunLock } from '../domain/run-lock'
import { takeSendTurn } from '../domain/send-turns'
import { sendIbOrdersFrom } from '../wire/ib-orders'
import { fetchCloseOutcome, type CloseOutcome } from './close'
import type { DayDeps } from './day'
import { holdForJump, pausedDay, sendAgain } from './ib-day-paused'
import { skippedDay, type IbOutcome } from './ib-day-skip'
import { noticeOnce } from './ib-morning-state'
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

async function planRun(deps: DayDeps, listed: IbRunRow, today: ISODate, pass: Pass): Promise<IbOutcome> {
  const { splitPending } = pass
  const { repos } = deps
  // A run that was blocked when the pass looked and is not any more under the skip's lock is planned once more in this pass; the second
  // time `skippedDay` writes the skip from the plan it reads, or counts the run `failed` for the next pass.
  const afterWaiting = async (outcome: IbOutcome | 'replan'): Promise<IbOutcome> =>
    outcome === 'replan' ? planRun(deps, listed, today, { ...pass, retried: true }) : outcome
  if (await repos.ibDayLogRepo.latestForDate(listed.id, today, SENT_KINDS)) return sendAgain(deps, listed, today)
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
  const recorded = await repos.priceSplitRepo.listForTicker(listed.ticker)
  if (splitSuspected({ closes, corrections, recorded, prev, prev2, late: pass.late })) {
    const prevClose = closeOn(closes, prev2)
    const evidence: IbHoldEvidence = lastClose !== null && prevClose !== null
      ? { splitTrigger: 'closes', priceBefore: prevClose, priceAfter: lastClose }
      : { splitTrigger: 'missing', priceBefore: null, priceAfter: null }
    const run = await pauseForSplit(repos, listed.id, today, evidence)
    if (!run) return 'nothing'
    const view = { runId: run.id, name: run.name, ticker: run.ticker, prevDate: prev2, prevClose, lastDate: prev, lastClose }
    const provisional = await provisionalOnly(repos.ibDayLogRepo, run.id, today)
    await notifyDay(deps, run.id, renderIbSplitHold({ ...view, provisional }, langOf(deps.digestLang)), 'ib-split')
    return 'paused'
  }
  if (lastClose === null) return afterWaiting(await skippedDay(deps, listed.id, today, 'no-data', pass.retried))

  // Inside a pass only the step before the loop stores the day's price (the request, else the stored 04:00 candle); the loop only reads it,
  // and with none stored the plan is provisional. A price that appears meanwhile is stored by the next pass's step or candle run, which
  // replaces every provisional run on the ticker once.
  // The stored row is read under the run lock, right before the plan: a price stored meanwhile by the candle job's reference step, which then
  // finds nothing sent and sends nothing, is in the plan, and the row is final and not one nobody replaces.
  const step = await withRunLock(listed.id, async () => {
    const run = await repos.ibRunRepo.get(listed.id)
    if (!run || run.status !== 'active') return null
    if (await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) return null
    const ref = await repos.ibRefPriceRepo.get(listed.ticker, today)
    const { parts, cycle, morning, waiting, waitingClose, days, expectedSplit } = await readDay(repos, run, today)
    const splitBlock = splitBlockFor(parts, ref, morning, today, today)
    const plan = planFor(parts, cycle, morning, { storedRef: ref, date: today, waiting, waitingClose, expectedSplit, splitBlock, assumed: { days, on: today } })
    if (plan.blocked === 'paused') {
      if (!(await repos.ibDayLogRepo.latestForDate(run.id, today, ['paused']))) await repos.ibDayLogRepo.insert(logRow('paused', run.id, cycle.seq, plan))
      return { outcome: 'paused' as const }
    }
    if (plan.blocked === 'split-jump') {
      if (splitBlock?.kind !== 'jump') throw new Error(`ib run ${run.id}: the plan is blocked split-jump with no jump block`)
      return { outcome: 'jump' as const, block: splitBlock }
    }
    if (plan.blocked !== null) return { outcome: 'skipped' as const, reason: plan.blocked === 'no-close' ? ('no-data' as const) : plan.blocked }
    // One read: the text and the button labels sent after the lock and the send turn are in the language of this read.
    const lang = langOf(deps.digestLang)
    const chunks = renderIbOrders(ordersViewOf(run, cycle, plan, false, false, bookedTakeProfitShares(parts.fills, plan.date)), lang)
    const logId = await repos.ibDayLogRepo.insert(logRow('morning', run.id, cycle.seq, plan, epochSeconds(deps.now)))
    const logged = await guardPending(repos, logId, async () => {
      await liftDayHold(repos, run.id, today)
      return { logId, chunks, turn: takeSendTurn(repos.ibDayLogRepo, run.id) }
    })
    return { outcome: 'sent' as const, run, logged, plan, lang }
  })
  if (!step) return 'nothing'
  if (step.outcome === 'sent') {
    try {
      await sendIbOrdersFrom(repos.ibDayLogRepo, step.run.id, step.logged, () => ({
        deps: { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }, plan: step.plan, lang: step.lang,
      }))
    } finally {
      step.logged.turn.done()
    }
    return 'sent'
  }
  if (step.outcome === 'paused') return 'paused'
  if (step.outcome === 'jump') return holdForJump(deps, listed.id, today, step.block)
  return afterWaiting(await skippedDay(deps, listed.id, today, step.reason, pass.retried))
}
