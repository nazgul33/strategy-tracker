import { nextTradingDay } from '@st/calendar'
import { DomainError, type ISODate } from '@st/core'
import { defaultIbSettings, reverseFits, type IbSettings, type IbSplits, type IbTakeProfitType } from '@st/strategies/infinite-buying'
import { isValidCostPpm } from '../ppm'
import { normTicker } from '../ticker'
import type { PriceSplitPendingRepo, RunStatus } from '../repo-types'
import { RUN_TRANSITIONS } from '../run-transitions'
import { withRunLock } from '../run-lock'
import { markCancelledLocked, type IbCancelLogged } from './cancel-day'
import { isInt32, INT32_MAX } from '../int32'
import { asOfDay, refuseClosed } from './closed'
import { ensureCycle } from './cycles'
import { dayStateOf } from './day-plan'
import { dayDelivery } from './delivery'
import { endedNoFunds, endedNow } from './entry'
import { expectedSplitFor } from './expected-split'
import type { IbLoadRepos } from './load'
import { orderDay, pauseFrom, type NyNow } from './order-day'
import { reverseChoiceApplies } from './plan-blocked'
import { withChange, type IbReverseCarried } from './reverse-change'
import { splitBlockFor } from './split-block'
import type { IbRepos, IbRunRow, NewIbRun } from './repo-types'
import { buildIbDetail, buildIbSummary, type IbRunDetail, type IbRunSummary } from './view'

export class IbBadInput extends Error {
  constructor(readonly field: string) {
    super(`invalid ${field}`)
  }
}

const MAX_NAME = 128
const MAX_TICKER = 16
const present = (v: unknown) => v !== undefined
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

function intIn(field: string, v: unknown, min: number, max: number): number {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new IbBadInput(field)
  return v as number
}

/** Throws IbBadInput('reverseAboveTenths') unless the value is null/undefined or fits every one of `splits`. */
export function checkReverseFits(tenths: number | null | undefined, splits: readonly IbSplits[]): void {
  if (tenths === null || tenths === undefined) return
  if (!splits.every((n) => reverseFits(tenths, n))) throw new IbBadInput('reverseAboveTenths')
}

/**
 * `defaults` fills the settings a body leaves out; with null every setting and the fee rate are required, except the two reverse
 * settings: `reverseAboveTenths` is carried only when the body (or the defaults) has it, null meaning N − 1, and must fit the body's splits;
 * `reverseOnPrice` is carried only when present and must then be a boolean.
 */
export function parseIbSettings(body: any, defaults: IbSettings | null): { settings: IbSettings; costPpm: number | undefined } {
  const pick = (k: keyof IbSettings): unknown => (present(body?.[k]) || defaults === null ? body?.[k] : defaults[k])
  const splits = pick('splits')
  if (splits !== 20 && splits !== 30 && splits !== 40) throw new IbBadInput('splits')
  const poolCents = intIn('poolCents', pick('poolCents'), splits, INT32_MAX)
  const volatilityPpm = intIn('volatilityPpm', pick('volatilityPpm'), 1, 999_999)
  const takeProfitPpm = intIn('takeProfitPpm', pick('takeProfitPpm'), 1, 5_000_000)
  const takeProfitType = pick('takeProfitType')
  if (takeProfitType !== 'normal' && takeProfitType !== 'loc') throw new IbBadInput('takeProfitType')
  const acceptancePpm = intIn('acceptancePpm', pick('acceptancePpm'), 1, 999_999)
  const firstBigPpm = intIn('firstBigPpm', pick('firstBigPpm'), 0, acceptancePpm)
  const midBigPpm = intIn('midBigPpm', pick('midBigPpm'), 0, acceptancePpm)
  const ladderCoverPpm = intIn('ladderCoverPpm', pick('ladderCoverPpm'), 1, 999_999)
  const ladderMaxRows = intIn('ladderMaxRows', pick('ladderMaxRows'), 0, 30)
  const compounding = pick('compounding')
  if (typeof compounding !== 'boolean') throw new IbBadInput('compounding')
  const reverse = pick('reverseAboveTenths')
  if (reverse !== undefined && reverse !== null && typeof reverse !== 'number') throw new IbBadInput('reverseAboveTenths')
  checkReverseFits(reverse, [splits])
  const onPrice = pick('reverseOnPrice')
  if (onPrice !== undefined && typeof onPrice !== 'boolean') throw new IbBadInput('reverseOnPrice')
  let costPpm: number | undefined
  if (present(body?.costPpm)) {
    if (!isValidCostPpm(body.costPpm)) throw new IbBadInput('costPpm')
    costPpm = body.costPpm
  } else if (defaults === null) {
    throw new IbBadInput('costPpm')
  }
  return {
    settings: {
      splits: splits as IbSplits, poolCents, volatilityPpm, takeProfitPpm, takeProfitType: takeProfitType as IbTakeProfitType, acceptancePpm,
      firstBigPpm, midBigPpm, ladderCoverPpm, ladderMaxRows, compounding,
      ...(reverse === undefined ? {} : { reverseAboveTenths: reverse }),
      ...(onPrice === undefined ? {} : { reverseOnPrice: onPrice }),
    },
    costPpm,
  }
}

const SETTING_KEYS = [
  'splits', 'poolCents', 'volatilityPpm', 'takeProfitPpm', 'takeProfitType', 'acceptancePpm', 'firstBigPpm', 'midBigPpm', 'ladderCoverPpm',
  'ladderMaxRows', 'compounding', 'reverseAboveTenths', 'reverseOnPrice', 'costPpm',
] as const

/**
 * A settings body over a stored run: a field the body leaves out keeps the run's value, the fee rate included (`costPpm` undefined: it is not
 * written). The two reverse keys stay absent unless the body has them, so a body without them never moves a change row. A body carrying none
 * of the settings is IbBadInput('settings').
 */
export function parseIbSettingsPatch(body: any, run: IbRunRow): { settings: IbSettings; costPpm: number | undefined } {
  if (!SETTING_KEYS.some((k) => present(body?.[k]))) throw new IbBadInput('settings')
  const { reverseAboveTenths: _t, reverseOnPrice: _p, ...kept } = run
  return parseIbSettings(body, defaultsOf(kept))
}

function defaultsOf(r: IbSettings): IbSettings {
  return {
    splits: r.splits, poolCents: r.poolCents, volatilityPpm: r.volatilityPpm, takeProfitPpm: r.takeProfitPpm, takeProfitType: r.takeProfitType,
    acceptancePpm: r.acceptancePpm, firstBigPpm: r.firstBigPpm, midBigPpm: r.midBigPpm, ladderCoverPpm: r.ladderCoverPpm,
    ladderMaxRows: r.ladderMaxRows, compounding: r.compounding,
  }
}

export function parseIbCreate(body: any, defaultCostPpm: number, today: ISODate): NewIbRun {
  if (!nonEmpty(body?.name) || body.name.length > MAX_NAME) throw new IbBadInput('name')
  if (!nonEmpty(body?.ticker) || body.ticker.length > MAX_TICKER) throw new IbBadInput('ticker')
  if (!isInt32(body?.poolCents)) throw new IbBadInput('poolCents')
  const ticker = normTicker(body.ticker)
  const { settings, costPpm } = parseIbSettings(body, defaultIbSettings(ticker, body.poolCents))
  return { ...settings, ticker, name: body.name, costPpm: costPpm ?? defaultCostPpm, startDate: today }
}

/** `clock`: the writer's clock, read at the insert of a `resend` row (`logPlan`); absent, the read clock's `now.at` stands. */
export interface IbReadDeps { repos: IbLoadRepos; now: NyNow; clock?: () => number }
/** What the order day's plan is read through (`readForPlan`): the run's reads and the recorder's pending splits (`priceSplitPendingRepo`). */
export interface IbPlanDeps extends IbReadDeps { repos: IbLoadRepos & { priceSplitPendingRepo: Pick<PriceSplitPendingRepo, 'list'> } }
/** What the run page and the runs list read: the plan's deps and the count of waiting screenshot rows. */
export interface IbViewDeps extends IbPlanDeps { repos: IbPlanDeps['repos'] & Pick<IbRepos, 'ibPendingRepo'> }

/** Inside the run lock: the parts, the current cycle, the morning of the order day and whether that cycle is waiting to be settled. */
export async function readLocked(run: IbRunRow, deps: IbReadDeps) {
  const { repos, now } = deps
  const current = (await repos.ibRunRepo.get(run.id)) ?? run
  const target = asOfDay(current, orderDay(now))
  const read = await ensureCycle(current, repos, target)
  return { ...read, target }
}

/**
 * `readLocked`, the split the calendar expects for the order day, the day's stored reference and the split block the plan stands on
 * (`splitBlockFor`, the block of the order day with today's date for the jump test) and whether a split of the run's ticker is pending
 * (reported by the provider, not recorded: the stored prices are on the old basis, so the plan is `split-pending`), and whether the order day
 * has a cancel mark: what a plan is built from. Inside the run lock.
 */
export async function readForPlan(run: IbRunRow, deps: IbPlanDeps) {
  const read = await readLocked(run, deps)
  const [expectedSplit, storedRef, pendingRows, mark] = await Promise.all([
    expectedSplitFor(read.parts, deps.repos, read.target), deps.repos.ibRefPriceRepo.get(read.parts.run.ticker, read.target),
    deps.repos.priceSplitPendingRepo.list(read.parts.run.ticker), deps.repos.ibDayCancelRepo.get(run.id, read.target),
  ])
  return {
    ...read, expectedSplit, storedRef, splitPending: pendingRows.length > 0, cancelled: mark !== null,
    splitBlock: splitBlockFor(read.parts, storedRef, read.morning, read.target, deps.now.today),
  }
}

/** Freezes the next cycle when the last one has ended, so a read can write; it never writes a log row. */
export function loadIbDetail(run: IbRunRow, deps: IbViewDeps): Promise<IbRunDetail> {
  return withRunLock(run.id, async () => {
    const read = await readForPlan(run, deps)
    const [waitingCount, settle, { undelivered }] = await Promise.all([
      deps.repos.ibPendingRepo.countPending(run.id), deps.repos.ibSettleRepo.latestForCycle(run.id, read.parts.cycles.at(-1)!.id),
      dayDelivery(deps.repos, run.id, read.target),
    ])
    return buildIbDetail({ ...read, now: deps.now, waitingCount, settle, undelivered })
  })
}

export async function loadIbSummaries(deps: IbViewDeps): Promise<IbRunSummary[]> {
  const runs = await deps.repos.ibRunRepo.list()
  return Promise.all(runs.map((run) => withRunLock(run.id, async () => {
    const [read, waitingCount] = await Promise.all([readLocked(run, deps), deps.repos.ibPendingRepo.countPending(run.id)])
    return buildIbSummary({ ...read, waitingCount })
  })))
}

/** `cancelled`: a pause that voided the orders sent today; the caller sends its message after the lock (`sendDayCancelled`). */
export type IbStatusAnswer = 'ok' | 'invalid-transition' | 'split-hold' | { cancelled: IbCancelLogged }

export function setIbStatus(run: IbRunRow, status: RunStatus, deps: IbReadDeps): Promise<IbStatusAnswer> {
  const { repos, now } = deps
  return withRunLock(run.id, async () => {
    const current = (await repos.ibRunRepo.get(run.id)) ?? run
    if (!(RUN_TRANSITIONS[current.status] ?? []).includes(status)) return 'invalid-transition'
    if (status === 'paused') {
      const day = await dayStateOf(repos, current.id, now.today)
      // Until today's close the day's orders are open at the broker: the pause and their cancel are one write. A marked day is cancelled already.
      if (orderDay(now) === now.today && (day.limit || day.close) && !day.cancelled) {
        const cancelled = await markCancelledLocked(repos, current.id, now.today, { cause: 'pause' }, 'owner')
        return cancelled === null ? 'ok' : { cancelled }
      }
      await repos.ibHoldRepo.insert({ runId: current.id, fromDate: pauseFrom(now, day.close), toDate: null, reason: 'owner' })
    } else {
      if (status === 'active' && current.holdReason !== null) return 'split-hold'
      await repos.ibHoldRepo.closeOpen(current.id, orderDay(now))
    }
    await repos.ibRunRepo.updateStatus(current.id, status, null, status === 'closed' ? now.today : undefined)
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
 * order day, or with `choice` 'next-day' from the trading day after it, and they replace the cycle's rows from that day; a save without a
 * reverse key never writes or moves a row, and neither does a save while the latest cycle has ended (with no funds for the next, or by an accepted
 * write before its end morning): only the run's values change then, and the cycle keeps its fee rate. With rows the run holds the raw values of the last one. A cycle that waits to be settled gets the rows.
 * A save that changes N (`splits`) while the latest cycle has ended with no funds for the next (`endedNoFunds`) is refused, 409 `ib-run-no-funds`, and
 * writes nothing: the cycle a lower N would open could never buy, and closing the run is the way out.
 * `choice` is the owner's choice of day for the change. Absent: the change is dated the order day and `honoured` is false. Given: the plan is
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
  const day = honoured && choice === 'next-day' ? nextTradingDay(target) : target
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
