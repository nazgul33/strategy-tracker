import { prevTradingDay, type ISODate } from '@st/calendar'
import type { Run } from '@st/core'
import { ageState } from '@st/strategies'
import { renderDigest } from '@st/telegram/digest'
import { langOf } from '@st/telegram/i18n'
import { outsideMorningWindow } from '../domain/day-window'
import { todayEt } from '../domain/ny-time'
import { ordersOutOf } from '../domain/orders-out'
import type { OrderRecord, RunRow } from '../domain/repo-types'
import { withRunLock } from '../domain/run-lock'
import type { RunSplitAnswerRow, SplitEventRow } from '../domain/run-split-types'
import { near } from '../domain/split-calendar'
import { openSplitFor, type OpenSplitRead } from '../domain/split-open'
import { scaleOrders, type NoOrdersWhy, type TodayAnswer } from '../domain/today-answer'
import { stopForFills } from '../domain/today-fills'
import { fetchCheckedClose } from './close'
import type { DayDeps } from './day'
import { computeAndSave, sendDigest } from './mr-day-plan'
import { notifyDay } from './notify'
import { closeThrough } from './split-hold-step'

const none = (why: NoOrdersWhy): TodayAnswer => ({ kind: 'none', why })
const mrRun = (run: RunRow) => ({ ...run, strategy: 'mr' as const })
const voidedForSplit = (o: OrderRecord): boolean => o.status === 'cancelled' && o.cancelReason === 'split'

/** The split event closed last, with the answer near its day, when an answer closed it on `today` (New York). */
async function answeredToday(
  deps: DayDeps, runId: number, today: ISODate,
): Promise<{ event: SplitEventRow; answer: RunSplitAnswerRow } | null> {
  const [events, answers] = await Promise.all([deps.repos.splitEventRepo.listForRun(runId), deps.repos.runSplitRepo.listForRun(runId)])
  const event = events.filter((e) => e.closedAt !== null).sort((a, b) => a.closedAt! - b.closedAt!).at(-1)
  if (event?.closedBy !== 'answered' || todayEt(new Date(event.closedAt! * 1000)) !== today) return null
  const answer = answers.find((a) => near(a.effectiveOn, event.effectiveOn))
  return answer === undefined ? null : { event, answer }
}

/** After "no split": the day's rows that the event voided are `open` again and listed, with no price asked for; null when there is none. */
async function reopenVoided(deps: DayDeps, runId: number, today: ISODate, voidedIds: readonly number[]): Promise<TodayAnswer | null> {
  const reopened = await withRunLock(runId, async () => {
    const run = await deps.repos.runRepo.get(runId)
    if (!run || run.status !== 'active') return 'inactive' as const
    const read = await openSplitFor(deps.repos, mrRun(run), today)
    if (read.open !== null) return 'inactive' as const
    const rows = (await deps.repos.orderRepo.listForRun(runId, today)).filter((o) => voidedForSplit(o) && voidedIds.includes(o.id))
    if (rows.length === 0) return null
    for (const o of rows) await deps.repos.orderRepo.setStatus(o.id, 'open', null)
    const state = ageState(await deps.repos.bucketRepo.loadState(runId), today, deps.params(run).maxAgeDays)
    return { run, rows, ages: state.ages, read }
  })
  if (reopened === null) return null
  if (reopened === 'inactive') return none('inactive')
  await sendAgain(deps, reopened.run, today, reopened.rows, reopened.ages, reopened.read)
  return { kind: 'sent', same: true }
}

/** The digest of the rows as they stand. The close it names is the stored one the morning planned from; with none stored the line is left out. */
async function sendAgain(
  deps: DayDeps, run: RunRow, today: ISODate, rows: readonly OrderRecord[], ages: Record<number, number>, read: OpenSplitRead,
): Promise<void> {
  const date = prevTradingDay(today)
  const stored = (await deps.repos.priceHistoryRepo.listForTicker(run.ticker, date)).find((r) => r.tradeDate === date)
  const ctx = stored === undefined ? { tradeDate: today }
    : { tradeDate: today, lastClose: closeThrough({ close: stored.close, closeDate: date }, read, today).close, lastCloseDate: date }
  const orders = rows.map((o) => ({ kind: o.kind, bucketIndex: o.bucketIdx, limitPrice: o.limitPrice, shares: o.shares }))
  const chunks = renderDigest(run as Run, { orders, skips: [], notices: [] }, ctx, langOf(deps.digestLang), ages, true)
  await notifyDay(deps, run.id, { record: chunks.join('\n\n'), send: chunks }, 'digest')
}

/**
 * Why no new list may be made for the day: it has one already, or the books miss a fill. `ratio`: of the split answered today, for the voided
 * orders. `denied`: he said "no split" today, and then no fill stops.
 */
async function refusal(
  deps: DayDeps, run: RunRow, today: ISODate, answer: RunSplitAnswerRow | null, denied: boolean,
): Promise<TodayAnswer | null> {
  const todays = await deps.repos.orderRepo.listForRun(run.id, today)
  if (todays.some((o) => !voidedForSplit(o))) return none('already-out')
  if (denied) return null
  const { stop, fills } = await stopForFills(deps.repos, mrRun(run), today)
  if (stop === null) return null
  if (stop === 'deleted-fills') return none(stop)
  const ratio = answer === null || answer.numerator === null || answer.denominator === null ? null
    : { numerator: answer.numerator, denominator: answer.denominator }
  return {
    kind: 'fill', fills, voided: scaleOrders(await ordersOutOf(deps.repos, mrRun(run), today), ratio),
    numerator: ratio?.numerator ?? null, denominator: ratio?.denominator ?? null,
  }
}

/**
 * Today's orders of a mean reversion run, after a split answer or a Resume. Only on a trading day from 07:30 (before it the morning job plans)
 * to the day's close (`sessionCloseOf`). After "no split" today the rows the event voided are open again, else the day is planned from the stored
 * state and the close read through the answers, when it has no orders but voided ones and the books miss no fill. The digest is sent after
 * the run lock is let go.
 */
export async function sendMrToday(deps: DayDeps, runId: number): Promise<TodayAnswer> {
  const today = deps.today()
  const listed = await deps.repos.runRepo.get(runId)
  if (!listed || listed.status !== 'active') return none('inactive')
  const closed = outsideMorningWindow((deps.now ?? (() => new Date()))(), today)
  if (closed !== null) return none(closed)

  const last = await answeredToday(deps, runId, today)
  const denied = last?.answer.kind === 'none'
  if (denied) {
    const again = await reopenVoided(deps, runId, today, last.event.voidedIds)
    if (again !== null) return again
  }
  const answer = last?.answer ?? null
  const early = await refusal(deps, listed, today, answer, denied)
  if (early !== null) return early
  if ((await deps.repos.priceSplitPendingRepo.list(listed.ticker)).length > 0) return none('prices-pending')
  const checked = await fetchCheckedClose(deps, listed, today)
  if (!checked) return none('no-close')

  const planned = await withRunLock(runId, async () => {
    const run = await deps.repos.runRepo.get(runId)
    if (!run || run.status !== 'active') return none('inactive')
    // Again under the lock: a morning job or a booking may have come in while the close was fetched.
    const late = await refusal(deps, run, today, answer, denied)
    if (late !== null) return late
    const read = await openSplitFor(deps.repos, mrRun(run), today)
    if (read.open !== null) return none('inactive')
    return { run, day: await computeAndSave(deps, run, today, closeThrough(checked, read, today).close) }
  })
  if ('kind' in planned) return planned
  await sendDigest(deps, planned.run, today, planned.day, checked.closeDate)
  return { kind: 'sent', same: false }
}
