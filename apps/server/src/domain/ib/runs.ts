import { DomainError, type ISODate } from '@st/core'
import type { IbSettings } from '@st/strategies/infinite-buying'
import type { PriceSplitPendingRepo, RunStatus } from '../repo-types'
import { RUN_TRANSITIONS } from '../run-transitions'
import { withRunLock } from '../run-lock'
import { openSplitDto, type OpenSplitRepos } from '../split-open'
import { markCancelledLocked, type IbCancelLogged } from './cancel-day'
import { asOfDay, refuseClosed } from './closed'
import { closedForRun } from './closed-answer'
import { ensureCycle } from './cycles'
import { dayCancelView } from './day-cancel-view'
import { closeFixedOf, dayStateOf, mayFixAgain, storedDaysOf, type IbAgainRepos } from './day-plan'
import { dayDelivery } from './delivery'
import { endedNoFunds, endedNow } from './entry'
import { expectedSplitFor } from './expected-split'
import { latePrice } from './late-price'
import type { IbLoadRepos } from './load'
import { orderDay, pauseFrom, type NyNow } from './order-day'
import { askAgainUntil } from './session-close'
import { reverseChoiceApplies } from './plan-blocked'
import { reverseDayFor, withChange, type IbReverseCarried } from './reverse-change'
import { checkReverseFits, parseIbSettingsPatch } from './settings-parse'
import { rowBlockLocked, splitBlockFor } from './split-block'
import type { IbRepos, IbRunRow } from './repo-types'
import { buildIbDetail, buildIbSummary, type IbRunDetail, type IbRunSummary } from './view'

export { checkReverseFits, IbBadInput, parseIbCreate, parseIbSettings, parseIbSettingsPatch } from './settings-parse'

/** `clock`: the writer's clock, read when a day's parts are fixed (`fixDayLocked`) or a `resend` row is written (`logStoredDay`); absent, the read clock's `now.at` stands. */
export interface IbReadDeps { repos: IbLoadRepos; now: NyNow; clock?: () => number }
/** What the order day's plan is read through (`readForPlan`): the run's reads, `mayFixAgain`'s and the recorder's pending splits (`priceSplitPendingRepo`). `ibDayNoticeRepo`: for a day that is voided. */
export interface IbPlanDeps extends IbReadDeps { repos: IbLoadRepos & IbAgainRepos & Pick<IbRepos, 'ibDayNoticeRepo'> & { priceSplitPendingRepo: Pick<PriceSplitPendingRepo, 'list'> } }
/** What the run page and the runs list read: the plan's deps, the count of waiting screenshot rows, the run's "The market is open" mark and the open split. */
export interface IbViewDeps extends IbPlanDeps {
  repos: IbPlanDeps['repos'] & OpenSplitRepos & Pick<IbRepos, 'ibPendingRepo' | 'ibDayLogRepo'>
}

const openSplitOf = (run: IbRunRow, deps: IbViewDeps) => openSplitDto(deps.repos, { ...run, strategy: 'ib' }, deps.now.today)

/** Inside the run lock: the parts, the current cycle, the morning of the order day and whether that cycle is waiting to be settled. */
export async function readLocked(run: IbRunRow, deps: IbReadDeps) {
  const { repos, now } = deps
  const current = (await repos.ibRunRepo.get(run.id)) ?? run
  const target = asOfDay(current, orderDay(now))
  const read = await ensureCycle(current, repos, target)
  return { ...read, target }
}

/**
 * `readLocked`, the split the calendar expects for the order day, the day's reference price (a live fixed day is judged on the price its orders
 * were made on, so that asking for the stored one again changes nothing by itself) and the split block the plan stands on
 * (`splitBlockFor`, the block of the order day with today's date for the jump test) and whether a split of the run's ticker is pending
 * (reported by the provider, not recorded: the stored prices are on the old basis, so the plan is `split-pending`), the order day's cancel
 * mark, and whether that mark stops the day (`cancelled`: not for a day that may be fixed again): what a plan is built from. Inside the run lock.
 */
export async function readForPlan(run: IbRunRow, deps: IbPlanDeps) {
  const read = await readLocked(run, deps)
  const [expectedSplit, stored, pendingRows, mark] = await Promise.all([
    expectedSplitFor(read.parts, deps.repos, read.target), deps.repos.ibRefPriceRepo.get(read.parts.run.ticker, read.target),
    deps.repos.priceSplitPendingRepo.list(read.parts.run.ticker), deps.repos.ibDayCancelRepo.get(run.id, read.target),
  ])
  const [day] = mark === null ? storedDaysOf(await deps.repos.ibDayPlanRepo.forDates(run.id, [read.target])) : []
  const made = (day?.close ?? day?.limit)?.price
  // An old day sent on the last close has no price of the day to judge on.
  const storedRef: typeof stored = made?.source === 'premarket' || made?.source === 'regular'
    ? { ticker: read.parts.run.ticker, tradeDate: read.target, price: made.price, source: made.source, pricedAt: made.at }
    : stored
  const cancelled = mark !== null && (await mayFixAgain(deps.repos, run.id, read.target, deps.now.time)) !== 'yes'
  return {
    ...read, expectedSplit, storedRef, splitPending: pendingRows.length > 0, cancelled, mark,
    splitBlock: splitBlockFor(read.parts, storedRef, read.target, deps.now.today),
  }
}

/** Freezes the next cycle when the last one has ended, so a read can write; it never writes a log row. */
export function loadIbDetail(run: IbRunRow, deps: IbViewDeps): Promise<IbRunDetail> {
  return withRunLock(run.id, async () => {
    const read = await readForPlan(run, deps)
    const [waitingCount, settle, { undelivered }, rows, splitHold] = await Promise.all([
      deps.repos.ibPendingRepo.countPending(run.id), deps.repos.ibSettleRepo.latestForCycle(run.id, read.parts.cycles.at(-1)!.id),
      dayDelivery(deps.repos, run.id, read.target), deps.repos.ibDayPlanRepo.forDates(run.id, [read.target]), openSplitOf(read.parts.run, deps),
    ])
    const { today } = deps.now
    // the order day is past today once today's close has passed: a press has nothing to start then
    const marketClosed = read.parts.run.status === 'active' && read.target === today && (await closedForRun(deps.repos, run.id, today))
      && !closeFixedOf(await dayStateOf(deps.repos, run.id, today, deps.now.time))
    const dayCancel = await dayCancelView(deps.repos, read.parts.run, deps.now)
    // Of a live list only: its orders were made on the price `readForPlan` read.
    const late = read.mark === null && rows.length > 0 && read.storedRef
      ? await latePrice(deps.repos, run.id, read.target, read.storedRef.price, read.parts) : undefined
    const detail = buildIbDetail({ ...read, now: deps.now, waitingCount, settle, undelivered, stored: { rows, cancel: read.mark }, marketClosed, splitHold, dayCancel })
    const askAgain = detail.plan.blocked === 'price-old-terms' ? askAgainUntil(today, deps.now.time) : null
    return {
      ...detail, ...(late ? { lateList: { before: String(late.before), after: String(late.after) } } : {}),
      ...(askAgain === null ? {} : { askAgainUntil: askAgain }),
    }
  })
}

export async function loadIbSummaries(deps: IbViewDeps): Promise<IbRunSummary[]> {
  const runs = await deps.repos.ibRunRepo.list()
  const { today } = deps.now
  // The price of today of each ticker, read once.
  const tickers = [...new Set(runs.map((run) => run.ticker))]
  const refs = new Map(await Promise.all(tickers.map(async (t) => [t, await deps.repos.ibRefPriceRepo.get(t, today)] as const)))
  return Promise.all(runs.map((run) => withRunLock(run.id, async () => {
    const [read, waitingCount] = await Promise.all([readLocked(run, deps), deps.repos.ibPendingRepo.countPending(run.id)])
    const blocked = await rowBlockLocked(deps.repos, read.parts, refs.get(run.ticker) ?? null, read.target, today)
    return { ...buildIbSummary({ ...read, waitingCount }), splitHold: await openSplitOf(read.parts.run, deps), blocked }
  })))
}

/** `cancelled`: a pause that voided the orders sent today; the caller sends its message after the lock (`sendDayCancelled`). */
export type IbStatusAnswer = 'ok' | 'invalid-transition' | { cancelled: IbCancelLogged }

/** Pauses or closes a run. Resuming is `resumeRun`'s, the only way back to active. */
export function setIbStatus(run: IbRunRow, status: Exclude<RunStatus, 'active'>, deps: IbPlanDeps): Promise<IbStatusAnswer> {
  const { repos, now } = deps
  return withRunLock(run.id, async () => {
    const current = (await repos.ibRunRepo.get(run.id)) ?? run
    if (!(RUN_TRANSITIONS[current.status] ?? []).includes(status)) return 'invalid-transition'
    if (status === 'paused') {
      const day = await dayStateOf(repos, current.id, now.today, now.time)
      // Until today's close the day's orders are open at the broker: the pause and their cancel are one write. A marked day is cancelled already.
      if (orderDay(now) === now.today && (day.limit || day.close) && !day.cancelled) {
        const cancelled = await markCancelledLocked(repos, current.id, now.today, { cause: 'pause' }, 'owner')
        return cancelled === null ? 'ok' : { cancelled }
      }
      await repos.ibHoldRepo.insert({ runId: current.id, fromDate: pauseFrom(now, closeFixedOf(day)), toDate: null, reason: 'owner' })
    } else await repos.ibHoldRepo.closeOpen(current.id, orderDay(now))
    await repos.ibRunRepo.updateStatus(current.id, status, status === 'closed' ? now.today : undefined)
    return 'ok'
  })
}

/** The reverse keys a settings body carries: a key that is present is carried (tenths null: N − 1). */
export function carriedOf(s: IbSettings): IbReverseCarried {
  return { ...(s.reverseAboveTenths !== undefined ? { tenths: s.reverseAboveTenths } : {}), ...(s.reverseOnPrice !== undefined ? { onPrice: s.reverseOnPrice } : {}) }
}

export type IbReverseFrom = 'order-day' | 'next-day'

export interface IbSettingsSaved {
  /** The choice was given and judged to apply under the save's lock. */
  honoured: boolean
  /** The change row's day; null when none was written. */
  changeOn: ISODate | null
}

/**
 * Null when the run does not exist. An ended cycle is frozen first, so the fee rate lands on the cycle that is current. The threshold (the
 * body's, else the run's) must fit the latest cycle's splits and the saved ones, else IbBadInput('reverseAboveTenths') and nothing is written.
 * When the body carries a reverse key (`reverseAboveTenths` or `reverseOnPrice`, not undefined) `withChange` gives the cycle's rows from the
 * order day, or from the trading day after it once the order day's close orders are fixed (`closeFixedOf`) or with `choice` 'next-day'
 * (`reverseDayFor`), and they replace the cycle's rows from that day; a save without a
 * reverse key never writes or moves a row, and neither does a save while the latest cycle has ended (with no funds for the next, or by an accepted
 * write before its end morning): only the run's values change then, and the cycle keeps its fee rate. With rows the run holds the raw values of the last one. A cycle that waits to be settled gets the rows.
 * A save that changes N (`splits`) while the latest cycle has ended with no funds for the next (`endedNoFunds`) is refused, 409 `ib-run-no-funds`, and
 * writes nothing: the cycle a lower N would open could never buy, and closing the run is the way out.
 * `choice` is the owner's choice of day for the change. Absent: `honoured` is false. Given: the plan is
 * read under the lock (`readForPlan`, in place of `ensureCycle`) and `honoured` is whether the choice means anything for the run
 * (`reverseChoiceApplies`); a choice that is not honoured is read as 'order-day'.
 */
export function updateIbSettings(
  runId: number, s: IbSettings, costPpm: number, deps: IbPlanDeps, choice?: IbReverseFrom,
): Promise<IbSettingsSaved | null> {
  return withRunLock(runId, () => writeLocked(runId, () => ({ settings: s, costPpm }), deps, choice))
}

/**
 * `updateIbSettings` for a body that names only what changes: under the run lock the body is merged over the stored run
 * (`parseIbSettingsPatch`), so a stale form never puts back a value another save has changed. A body with no cost leaves the fee rates alone.
 */
export function patchIbSettings(runId: number, body: unknown, deps: IbPlanDeps, choice?: IbReverseFrom): Promise<IbSettingsSaved | null> {
  return withRunLock(runId, () => writeLocked(runId, (run) => parseIbSettingsPatch(body, run), deps, choice))
}

async function writeLocked(
  runId: number, parse: (run: IbRunRow) => { settings: IbSettings; costPpm: number | undefined }, deps: IbPlanDeps, choice?: IbReverseFrom,
): Promise<IbSettingsSaved | null> {
  const run = await deps.repos.ibRunRepo.get(runId)
  if (!run) return null
  refuseClosed(run)
  const { settings: s, costPpm } = parse(run)
  // the run is not closed here (`refuseClosed`), so the order day is the day it works with
  const target = orderDay(deps.now)
  const planned = choice === undefined ? null : await readForPlan(run, deps)
  const { parts, cycle, morning, waiting } = planned ?? (await ensureCycle(run, deps.repos, target))
  const honoured = planned !== null && reverseChoiceApplies(planned)
  // A run with no funds for a new cycle has nothing to gain from another N: the cycle that a lower N would open could never buy (R4).
  if (endedNoFunds(morning, waiting) && s.splits !== run.splits) throw new DomainError('ib-run-no-funds')
  const carried = carriedOf(s)
  const resolved = carried.tenths !== undefined ? carried.tenths : (run.reverseAboveTenths ?? null)
  checkReverseFits(resolved, [cycle.splits, s.splits])
  // An ended cycle is never touched, whether the replay found it ended with no funds for the next or an accepted write ended it before its end
  // morning: the next one opens with the run's values, which this save sets. One that waits to be settled may go on (settled as not filled), so
  // it gets the rows and the fee rate.
  const ended = endedNow(morning, waiting, await deps.repos.ibSettleRepo.latestForCycle(runId, cycle.id))
  // read under the save's lock, which a fix of the day takes too
  const closeFixed = closeFixedOf(await dayStateOf(deps.repos, runId, target, deps.now.time))
  const day = reverseDayFor({ target, closeFixed, choice, honoured })
  const rows = (carried.tenths !== undefined || carried.onPrice !== undefined) && !ended ? withChange(parts, cycle, day, carried) : null
  const rewrite = rows === null ? undefined : { runId, cycleId: cycle.id, from: day, rows }
  // With a rewrite the run holds what its last row says, so that the run's values and the replay never drift apart.
  const last = rows?.[rows.length - 1]
  const { reverseAboveTenths: _t, reverseOnPrice: _p, ...rest } = s
  const stored = last !== undefined ? { reverseAboveTenths: last.reverseAboveTenths, reverseOnPrice: last.reverseOnPrice }
    : { ...(carried.tenths !== undefined ? { reverseAboveTenths: carried.tenths } : {}), ...(carried.onPrice !== undefined ? { reverseOnPrice: carried.onPrice } : {}) }
  await deps.repos.ibRunRepo.updateSettings(runId, { ...rest, ...stored }, costPpm, rewrite, ended)
  return { honoured, changeOn: rewrite === undefined ? null : day }
}
