import { prevTradingDay, type ISODate } from '@st/calendar'
import type { Run } from '@st/core'
import { ageState } from '@st/strategies'
import { renderDigest } from '@st/telegram/digest'
import { langOf } from '@st/telegram/i18n'
import { outsideMorningWindow } from '../domain/day-window'
import { todayEt } from '../domain/ny-time'
import type { OrderRecord, RunRow } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import type { RunSplitAnswerRow } from '../domain/run-split-types'
import { openSplitFor, type OpenSplit, type OpenSplitRead } from '../domain/split-open'
import type { NoOrdersWhy, TodayAnswer } from '../domain/today-answer'
import { fillRuleAnswer, splitClosedToday } from '../domain/today-fills'
import { fetchCheckedClose, fetchClose } from './close'
import type { DayDeps } from './day'
import { computeAndSave, sendDigest, type PlannedDay } from './mr-day-plan'
import { notifyDay } from './notify'
import { closeThrough } from './split-hold-step'

const none = (why: NoOrdersWhy): TodayAnswer => ({ kind: 'none', why })
const mrRun = (run: RunRow) => ({ ...run, strategy: 'mr' as const })
export const voidedForSplit = (o: OrderRecord): boolean => o.status === 'cancelled' && o.cancelReason === 'split'

/** Whether a row of today stands in the way of a new list. `owed` (after figures): only one at the broker, or one that says a fill exists. */
export const stopsList = (o: OrderRecord, owed: boolean): boolean => (owed
  ? o.status === 'open' || o.status === 'filled' || o.cancelReason === 'broker-filled'
  : !voidedForSplit(o))

/** `sendMrToday`'s answer, but for a split open on a run that is still active, which here comes with the split: the morning job names it. */
export type MrTodayAnswer = TodayAnswer | { kind: 'split-open'; split: OpenSplit }

/**
 * After "no split": today's rows cancelled for `split` are `open` again and listed, with no price asked for, when they are one list in the terms of
 * the books: no kind and bucket twice among them, and no answer with figures given today still stands. Any booked buy of today leaves the buy row
 * out, and a sell is left out once its bucket is no longer held. Else, or with no row left, null, with nothing written.
 */
async function reopenVoided(deps: DayDeps, runId: number, today: ISODate): Promise<MrTodayAnswer | null> {
  const reopened = await withRunLock<MrTodayAnswer | { run: RunRow; chunks: string[] } | null>(runId, async () => {
    const run = await deps.repos.runRepo.get(runId)
    if (!run || run.status !== 'active') return none('inactive')
    const read = await openSplitFor(deps.repos, mrRun(run), today)
    if (read.open !== null) return { kind: 'split-open', split: read.open }
    const voided = (await deps.repos.orderRepo.listForRun(runId, today)).filter(voidedForSplit)
    if (new Set(voided.map((o) => `${o.kind}:${o.bucketIdx}`)).size < voided.length) return null
    const figures = (await deps.repos.runSplitRepo.listForRun(runId)).some((a) => a.kind !== 'none' && todayEt(new Date(a.createdAtMs)) === today)
    if (figures) return null
    // All the list needs is read before the one write, so that a failure leaves either every row voided or the list to send.
    const state = ageState(await deps.repos.bucketRepo.loadState(runId), today, deps.params(run).maxAgeDays)
    const fills = (await deps.repos.fillRepo.listForRun(runId)).filter((f) => f.filledOn === today && f.side === 'buy')
    // A partly sold bucket keeps its sell: its order stays out at the broker, as a partial sell leaves an open row open.
    const gone = (o: OrderRecord) => o.kind === 'buy_loc'
      ? fills.length > 0
      : state.buckets[o.bucketIdx]!.state === 'empty'
    const rows = voided.filter((o) => !gone(o))
    if (rows.length === 0) return null
    const chunks = await listAgain(deps, run, today, rows, state.ages, read)
    await deps.repos.orderRepo.reopen(rows.map((o) => o.id))
    return { run, chunks }
  })
  if (reopened === null || 'kind' in reopened) return reopened
  await notifyDay(deps, reopened.run.id, { record: reopened.chunks.join('\n\n'), send: reopened.chunks }, 'digest')
  return { kind: 'sent', same: true }
}

/** The digest of the rows as they stand. The close it names is the stored one the morning planned from; with none stored the line is left out. */
async function listAgain(
  deps: DayDeps, run: RunRow, today: ISODate, rows: readonly OrderRecord[], ages: Record<number, number>, read: OpenSplitRead,
): Promise<string[]> {
  const date = prevTradingDay(today)
  const stored = (await deps.repos.priceHistoryRepo.listForTicker(run.ticker, date)).find((r) => r.tradeDate === date)
  const ctx = stored === undefined ? { tradeDate: today }
    : { tradeDate: today, lastClose: closeThrough({ close: stored.close, closeDate: date }, read, today).close, lastCloseDate: date }
  const orders = rows.map((o) => ({ kind: o.kind, bucketIndex: o.bucketIdx, limitPrice: o.limitPrice, shares: o.shares }))
  return renderDigest(run as Run, { orders, skips: [], notices: [] }, ctx, langOf(deps.digestLang), ages, true)
}

/** Why no new list may be made for the day: one is out, a row stands in the way, or the books miss a fill. `answer`: the split answered today. */
async function refusal(deps: DayDeps, run: RunRow, today: ISODate, answer: RunSplitAnswerRow | undefined, owed: boolean): Promise<TodayAnswer | null> {
  const denied = answer?.kind === 'none'
  const todays = await deps.repos.orderRepo.listForRun(run.id, today)
  if (todays.some((o) => o.status === 'open')) return none('already-out')
  // "No split" leaves what he had placed in the terms of the books: only with no row today is there nothing a fill could have taken from it.
  if (denied && todays.length === 0) return null
  // Asked before the closed rows: a row that a fill closed, or was cancelled beside it, is no list that is out.
  const stopped = await fillRuleAnswer(deps.repos, mrRun(run), today, denied ? undefined : answer)
  if (stopped !== null) return stopped
  // Not `already-out`: none of these rows is at the broker, and no list follows.
  return todays.some((o) => stopsList(o, owed)) ? none('blocked') : null
}

/**
 * Today's orders of a mean reversion run, after a split answer, a Resume, or from the morning job over voided rows. Only on a trading day from
 * 07:30 (before it the morning job plans) to the day's close (`sessionCloseOf`). After "no split" today the voided rows are open again when they
 * are one list (`reopenVoided`), else the day is planned from the stored state and the close read through the answers, when it has no orders but
 * voided ones and the books miss no fill. The digest is sent after the run lock is let go. `warn`: a missing close also sends
 * `warn-data-error`; the job says why itself. `owed`: an answer with figures, or the record after it, owes a new list: a row he cancelled
 * by hand does not stop it (`stopsList`).
 */
export async function sendMrTodayOrSplit(deps: DayDeps, runId: number, warn = false, owed = false): Promise<MrTodayAnswer> {
  const today = deps.today()
  const listed = await deps.repos.runRepo.get(runId)
  if (!listed || listed.status !== 'active') return none('inactive')
  const closed = outsideMorningWindow((deps.now ?? (() => new Date()))(), today)
  if (closed !== null) return none(closed)

  const answer = (await splitClosedToday(deps.repos, runId, today))?.answer
  if (answer?.kind === 'none') {
    const again = await reopenVoided(deps, runId, today)
    if (again !== null) return again
  }
  const early = await refusal(deps, listed, today, answer, owed)
  if (early !== null) return early
  if ((await deps.repos.priceSplitPendingRepo.list(listed.ticker)).length > 0) return none('prices-pending')
  const checked = warn ? await fetchCheckedClose(deps, listed, today) : await fetchClose(deps, listed.ticker, today)
  if (!checked) return none('no-close')

  const planned = await withRunLock<MrTodayAnswer | { run: RunRow; day: PlannedDay }>(runId, async () => {
    const run = await deps.repos.runRepo.get(runId)
    if (!run || run.status !== 'active') return none('inactive')
    // Again under the lock: a morning job or a booking may have come in while the close was fetched.
    const late = await refusal(deps, run, today, answer, owed)
    if (late !== null) return late
    const read = await openSplitFor(deps.repos, mrRun(run), today)
    if (read.open !== null) return { kind: 'split-open', split: read.open }
    return { run, day: await computeAndSave(deps, run, today, closeThrough(checked, read, today).close) }
  })
  if ('kind' in planned) return planned
  await sendDigest(deps, planned.run, today, planned.day, checked.closeDate)
  return { kind: 'sent', same: false }
}

/** `sendMrTodayOrSplit` in the wire's words. */
export async function sendMrToday(deps: DayDeps, runId: number, owed = false): Promise<TodayAnswer> {
  const answer = await sendMrTodayOrSplit(deps, runId, true, owed)
  return answer.kind === 'split-open' ? none('split-open') : answer
}
