import type { ISODate } from '@st/core'
import { defaultIbSettings, type IbSettings, type IbSplits, type IbTakeProfitType } from '@st/strategies/infinite-buying'
import { RUN_TRANSITIONS } from '../../http/routes/runs'
import { isValidCostPpm } from '../ppm'
import type { RunStatus } from '../repo-types'
import { withRunLock } from '../run-lock'
import { isInt32, INT32_MAX } from '../vr/runs'
import { ensureCycle } from './cycles'
import { expectedSplitFor } from './expected-split'
import type { IbLoadRepos } from './load'
import { orderDay, pauseFrom, type NyNow } from './order-day'
import { readingReference } from './reference-price'
import { SENT_KINDS } from './sent-orders'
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

/** `defaults` fills the settings a body leaves out; with null every setting and the fee rate are required. */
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
    },
    costPpm,
  }
}

export function parseIbCreate(body: any, defaultCostPpm: number, today: ISODate): NewIbRun {
  if (!nonEmpty(body?.name) || body.name.length > MAX_NAME) throw new IbBadInput('name')
  if (!nonEmpty(body?.ticker) || body.ticker.length > MAX_TICKER) throw new IbBadInput('ticker')
  if (!isInt32(body?.poolCents)) throw new IbBadInput('poolCents')
  const { settings, costPpm } = parseIbSettings(body, defaultIbSettings(body.ticker, body.poolCents))
  return { ...settings, ticker: body.ticker, name: body.name, costPpm: costPpm ?? defaultCostPpm, startDate: today }
}

export interface IbReadDeps { repos: IbLoadRepos; now: NyNow }
/** What the run page and the runs list read: the books' deps and the count of waiting screenshot rows. */
export interface IbViewDeps extends IbReadDeps { repos: IbLoadRepos & Pick<IbRepos, 'ibPendingRepo'> }

/** Inside the run lock: the parts, the current cycle, the morning of the order day and whether that cycle is waiting to be settled. */
export async function readLocked(run: IbRunRow, deps: IbReadDeps) {
  const { repos, now } = deps
  const current = (await repos.ibRunRepo.get(run.id)) ?? run
  const target = orderDay(now)
  const read = await ensureCycle(current, repos, target)
  return { ...read, target }
}

/** `readLocked` and the split the calendar expects for the order day: what a plan is built from. Inside the run lock. */
export async function readForPlan(run: IbRunRow, deps: IbReadDeps) {
  const read = await readLocked(run, deps)
  return { ...read, expectedSplit: await expectedSplitFor(read.parts, deps.repos, read.target) }
}

/** Freezes the next cycle when the last one has ended, so a read can write; it never writes a log row. */
export function loadIbDetail(run: IbRunRow, deps: IbViewDeps): Promise<IbRunDetail> {
  return withRunLock(run.id, async () => {
    const read = await readForPlan(run, deps)
    const [storedRef, waitingCount] = await Promise.all([
      readingReference(deps, read.parts.run.ticker, read.target), deps.repos.ibPendingRepo.countPending(run.id),
    ])
    return buildIbDetail({ ...read, storedRef, now: deps.now, waitingCount })
  })
}

export async function loadIbSummaries(deps: IbViewDeps): Promise<IbRunSummary[]> {
  const runs = await deps.repos.ibRunRepo.list()
  return Promise.all(runs.map((run) => withRunLock(run.id, async () => {
    const [read, waitingCount] = await Promise.all([readLocked(run, deps), deps.repos.ibPendingRepo.countPending(run.id)])
    return buildIbSummary({ ...read, waitingCount })
  })))
}

export function setIbStatus(run: IbRunRow, status: RunStatus, deps: IbReadDeps): Promise<'ok' | 'invalid-transition' | 'split-hold'> {
  const { repos, now } = deps
  return withRunLock(run.id, async () => {
    const current = (await repos.ibRunRepo.get(run.id)) ?? run
    if (!(RUN_TRANSITIONS[current.status] ?? []).includes(status)) return 'invalid-transition'
    if (status === 'paused') {
      const sent = (await repos.ibDayLogRepo.latestForDate(current.id, now.today, SENT_KINDS)) !== null
      await repos.ibHoldRepo.insert({ runId: current.id, fromDate: pauseFrom(now, sent), toDate: null, reason: 'owner' })
    } else {
      if (status === 'active' && current.holdReason !== null) return 'split-hold'
      await repos.ibHoldRepo.closeOpen(current.id, orderDay(now))
    }
    await repos.ibRunRepo.updateStatus(current.id, status, null)
    return 'ok'
  })
}

/** False when the run does not exist. An ended cycle is frozen first, so the fee rate lands on the cycle that is current. */
export function updateIbSettings(runId: number, s: IbSettings, costPpm: number, deps: IbReadDeps): Promise<boolean> {
  return withRunLock(runId, async () => {
    const run = await deps.repos.ibRunRepo.get(runId)
    if (!run) return false
    await ensureCycle(run, deps.repos, orderDay(deps.now))
    await deps.repos.ibRunRepo.updateSettings(runId, s, costPpm)
    return true
  })
}
