import type { ISODate } from '@st/core'
import type { Lang } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { expectedSplitNow } from '../domain/ib/expected-split'
import { nyNowOf, orderDay } from '../domain/ib/order-day'
import { referencePrice } from '../domain/ib/reference-price'
import type { IbDayLogRepo, IbRunRepo, IbRunRow } from '../domain/ib/repo-types'
import type { IbSendDeps } from '../domain/ib/resend'
import { SENT_KINDS } from '../domain/ib/sent-orders'
import { releaseExplainedHold } from '../domain/ib/split-hold'
import type { NewPriceSplit } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import type { RecordedContext } from '../market/splits'
import type { BroadcastDeps } from './broadcast'
import { resendAfterAmendment } from './ib-after-split-amend'
import { sendChangedOrders } from './ib-orders'

export interface IbAfterSplitDeps {
  repos: IbSendDeps['repos'] & { ibRunRepo: Pick<IbRunRepo, 'list' | 'get' | 'updateStatus'>; ibDayLogRepo: Pick<IbDayLogRepo, 'latestForDate'> } & Pick<BroadcastDeps<number>, 'notificationRepo'>
  /** Where orders messages go. */
  allowedChatIds: string[]
  send: (chatId: string, text: string, extra?: Record<string, unknown>) => Promise<void>
  lang: Lang
  today: () => string
  now?: () => Date
  /** The 04:30 job's pre-market fetch; left out, only the day's stored 04:00 candle can give the day's reference price, and with none the orders go out provisional on the last close. */
  fetchPreMarketPrice?: (ticker: string, date: ISODate) => Promise<bigint | null>
}

/**
 * Why a skipped row was written: the `blocked` of the plan state the row stores (`skippedDay` logs the plan it skipped on, and a plan
 * that is `split-expected` says so there). Null for a state that cannot be read.
 */
function blockedOf(stateJson: string): unknown {
  try {
    return (JSON.parse(stateJson) as { blocked?: unknown } | null)?.blocked ?? null
  } catch {
    return null
  }
}

/**
 * Under each run's lock, releases every paused IB run on the ticker held `split-suspected` whose open hold the split explains
 * (`explainsHold`): the hold ends on the order day and the run is active again; the split is then assumed as any recorded split.
 * Each run is read and released under its own lock, one after the other and never nested, so no lock of the after-split chain is held
 * here. Answers the released runs whose hold was raised today and that have no sent row today, or whose hold was a `premarket` one (its
 * message told the owner to cancel the orders sent): the ones whose orders the caller sends.
 * Never throws; a run that goes wrong is logged and the others go on.
 */
export async function releaseExplainedHolds(deps: IbAfterSplitDeps, split: { ticker: string; effectiveOn: ISODate }, today: ISODate): Promise<IbRunRow[]> {
  const { repos } = deps
  const released: IbRunRow[] = []
  let runs: IbRunRow[]
  try {
    runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'paused' && r.holdReason === 'split-suspected' && normTicker(r.ticker) === normTicker(split.ticker))
  } catch (e) {
    console.error('ib split holds released by a recorded split failed:', normTicker(split.ticker), String(e))
    return released
  }
  const now = nyNowOf(deps)
  for (const { id } of runs) {
    try {
      const answered = await withRunLock(id, async () => {
        const run = await repos.ibRunRepo.get(id)
        if (!run || run.status !== 'paused' || run.holdReason !== 'split-suspected') return null
        const hold = await releaseExplainedHold(repos, id, split.effectiveOn, orderDay(now), 'a recorded split', { runId: id, ticker: normTicker(split.ticker), splitOn: split.effectiveOn })
        if (hold === null) return null
        const sent = await repos.ibDayLogRepo.latestForDate(id, today, SENT_KINDS)
        // A premarket hold's message told the owner to cancel the orders already sent, so its run is sent the day's orders again.
        return hold.fromDate === today && (sent === null || hold.splitTrigger === 'premarket') ? { ...run, status: 'active' as const, holdReason: null } : undefined
      })
      if (answered) released.push(answered)
    } catch (e) {
      console.error('ib split hold released by a recorded split failed:', { runId: id }, String(e))
    }
  }
  return released
}

/**
 * After a split is recorded: every active IB run on its ticker that has a skipped row dated today written for an expected split and no
 * sent row today (whatever rows came after the skip, a provisional one included, so that the record makes provisional orders final) and
 * that the recorded split leaves unblocked (the expected split is worked out as the plan does: another calendar entry may still wait)
 * gets its orders through the path that sends changed orders after a settle. The plan shows the recorded split as assumed.
 * Today's reference price is stored first when it is not (once for the ticker), as the 04:30 job would for a planned run: the pre-market
 * price, else the close of the day's stored 04:00 candle, never the last close. With neither, one line says so and the orders go out
 * provisional on the last close, which the split's record has just refreshed to the new basis, and the owner is told so (the plan's own
 * `ib-provisional` line). The step acts only while the order day is today: once the day's session is over the
 * orders are left to the next morning's 04:30 job, which plans the run with that morning's pre-market price (one log line says so).
 * A run that has been sent since (this one or a resend) is left alone, so a second record sends nothing. Never rejects.
 * With the split's day (`effectiveOn`) it first releases the runs held for a split it explains (`releaseExplainedHolds`); those whose hold was
 * raised today and that have no sent row today (or that were held by a pre-market jump) join the runs sent below, each once.
 * It runs for every record that runs the chain (`onRecorded`: one that came with a refresh of stored prices, replaced an owner's split or
 * amended a provider's row), quiet records included, whether or not the notice is sent. A split recorded alone, with no stored price
 * before it and nothing replaced or amended, runs no step; the next morning's 04:30 job then plans the run.
 * For an amendment (`ctx.amendedFrom`) it ends with `resendAfterAmendment`, whatever came of the sends above: the runs it did not send
 * above that assumed the old ratio get their changed orders again.
 */
export function makeIbAfterSplit(
  deps: IbAfterSplitDeps,
): (split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }, ctx?: Pick<RecordedContext, 'amendedFrom'>) => Promise<void> {
  const { repos } = deps
  const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }

  async function waitingRuns(split: Pick<NewPriceSplit, 'ticker'>, today: ISODate): Promise<IbRunRow[]> {
    const runs = (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && normTicker(r.ticker) === normTicker(split.ticker))
    const waiting: IbRunRow[] = []
    for (const run of runs) {
      try {
        // Under the run lock: the 07:00 pass reads its plan and writes the skipped row in one hold of it, so a record that commits
        // between the two is read here only after the row exists. The lock is let go before the orders are sent (that takes it itself).
        const isWaiting = await withRunLock(run.id, async () => {
          if (await repos.ibDayLogRepo.latestForDate(run.id, today, SENT_KINDS)) return false
          // Whatever rows came after the skip (a provisional one of the owner's resend, say), the day was skipped for the split.
          const skipped = await repos.ibDayLogRepo.latestForDate(run.id, today, ['skipped'])
          return skipped !== null && blockedOf(skipped.stateJson) === 'split-expected'
        })
        if (isWaiting) waiting.push(run)
      } catch (e) {
        console.error('ib orders after a recorded split failed:', { runId: run.id }, String(e))
      }
    }
    return waiting
  }

  /** The runs the recorded split leaves unblocked: a run still blocked stores no reference price and is sent nothing. */
  async function unblocked(runs: IbRunRow[], day: ISODate): Promise<IbRunRow[]> {
    const free: IbRunRow[] = []
    for (const run of runs) {
      try {
        if ((await expectedSplitNow(run, repos, day)) === null) free.push(run)
      } catch (e) {
        console.error('ib orders after a recorded split failed:', { runId: run.id }, String(e))
      }
    }
    return free
  }

  /** Stores the day's reference price when there is one to store; with none the plan is provisional and one line says so. */
  async function ensureReference(ticker: string, day: ISODate): Promise<void> {
    const ref = await referencePrice({ repos, fetchPreMarketPrice: deps.fetchPreMarketPrice }, ticker, day)
    if (ref === null) console.log('ib orders after a recorded split: no pre-market price for the day, the plan is provisional:', { ticker: normTicker(ticker), day })
  }

  /** Sends the orders of the runs a record unblocked; answers the ids of the runs it sent. */
  async function sendWaiting(split: Pick<NewPriceSplit, 'ticker'> & { effectiveOn?: ISODate }): Promise<Set<number>> {
    const sent = new Set<number>()
    const now = nyNowOf(deps)
    // First, so that a run released here is planned and sent below as the runs that waited for an expected split are; a record with no day releases nothing.
    const released = split.effectiveOn === undefined ? [] : await releaseExplainedHolds(deps, { ticker: split.ticker, effectiveOn: split.effectiveOn }, now.today)
    const waiting = await waitingRuns(split, now.today)
    const candidates = [...waiting, ...released.filter((r) => !waiting.some((w) => w.id === r.id))]
    const runs = await unblocked(candidates, now.today)
    if (runs.length === 0) return sent
    // The record came before the close of the day the runs were skipped. After it the order day is tomorrow's: storing its reference price
    // now would take the place of the pre-market price the 04:30 job stores, and its orders would go out the evening before.
    const day = orderDay(now)
    if (day !== now.today) {
      console.log('ib orders after a recorded split: the order day is not today, the orders are left to the morning job:', { ticker: normTicker(split.ticker), today: now.today, orderDay: day })
      return sent
    }
    await ensureReference(split.ticker, day)
    for (const run of runs) {
      if (await sendChangedOrders(run, deps.lang, { repos, now, notify }, { sendProvisional: true })) sent.add(run.id)
    }
    return sent
  }

  return async (split, ctx) => {
    let sent = new Set<number>()
    try {
      sent = await sendWaiting(split)
    } catch (e) {
      console.error('ib orders after a recorded split failed:', normTicker(split.ticker), String(e))
    }
    // After the step's own sends, whatever came of them: a corrected ratio changes the orders of the runs that assumed the old one.
    if (ctx?.amendedFrom && split.effectiveOn !== undefined) await resendAfterAmendment(deps, { ticker: split.ticker, effectiveOn: split.effectiveOn }, sent)
  }
}

/** Runs the steps one after the other; a step that rejects is logged and does not stop the ones after it. */
export function inOrder<A extends unknown[]>(label: string, steps: ((...args: A) => Promise<void>)[]): (...args: A) => Promise<void> {
  return async (...args) => {
    for (const step of steps) {
      try {
        await step(...args)
      } catch (e) {
        console.error(label, String(e))
      }
    }
  }
}
