import type { ISODate } from '@st/core'
import type { IbSettings, IbSplits } from '@st/strategies/infinite-buying'
import type { RunStatus } from '../repo-types'
import type { IbCorrectionRepo, IbFillRepo } from './repo-types-fills'
import type { IbDayNoticeRepo, IbHoldRepo, IbRefPriceRepo } from './repo-types-day'
import type { IbDayLogRepo } from './repo-types-log'
import type { IbPendingRepo } from './repo-types-pending'
import type { IbDayCancelRepo, IbDayPlanRepo } from './repo-types-plan'
import type { IbSettledDayRepo, IbSettleRepo } from './repo-types-settle'
import type { SharedRunRow } from '../vr/repo-types'

export * from './repo-types-fills'
export * from './repo-types-day'
export * from './repo-types-log'
export * from './repo-types-pending'
export * from './repo-types-plan'
export * from './repo-types-settle'

export interface IbRunRow extends SharedRunRow, IbSettings {
  holdReason: 'split-suspected' | null
  /** The first day the run may assume fills for; null: it assumes none. */
  assumeFrom: ISODate | null
  /** The New York date the run was closed, set once with the status; null otherwise. */
  closedOn: ISODate | null
}
export interface NewIbRun extends IbSettings { ticker: string; name: string; costPpm: number; startDate: ISODate
  /** The broker account the run trades at (a `run_brokers` row at level manual); absent is an mPOP run. */
  brokerAccountId?: number
}
export class IbNameTakenError extends Error {
  constructor(name?: string) {
    super(name === undefined ? 'run name taken' : `run name taken: ${name}`)
    this.name = 'IbNameTakenError'
  }
}
export interface IbRunRepo {
  /** strategy_runs inner join ib_runs, ascending id. */
  list(): Promise<IbRunRow[]>
  get(id: number): Promise<IbRunRow | null>
  /** One transaction: strategy_runs, ib_runs (assume_from is the start date) and cycle 1. IbNameTakenError on a duplicate name. */
  create(input: NewIbRun): Promise<number>
  /**
   * Only a run that has an ib_runs row; the status and the hold reason are written together, and the pause cause is cleared. For `closed` with `closedOn` given, closed_on
   * becomes COALESCE(closed_on, closedOn) in the same transaction; any other call leaves it.
   */
  updateStatus(id: number, status: RunStatus, holdReason: 'split-suspected' | null, closedOn?: ISODate): Promise<void>
  /**
   * One transaction: ib_runs (reverse_above_tenths only when s.reverseAboveTenths !== undefined, reverse_on_price only when s.reverseOnPrice !== undefined),
   * strategy_runs.cost_ppm and the latest cycle's cost_ppm (both only when `costPpm` is given; the cycle's not when `latestEnded`: an ended cycle is
   * frozen, and the next one takes the run's rate), and with `rewrite`: the rewrite's cycle has its rows from `rewrite.from` on replaced by
   * `rewrite.rows`. No earlier cycle changes.
   */
  updateSettings(id: number, s: IbSettings, costPpm: number | undefined, rewrite?: IbReverseRewrite, latestEnded?: boolean): Promise<void>
}

export interface IbCycleRow {
  id: number; runId: number; seq: number; startDate: ISODate; poolCents: number; surplusCents: number
  splits: IbSplits; volatilityPpm: number; costPpm: number
  /** The highest ib_fills.id of the run when the cycle opened, 0 for none. */
  openFillId: number
  /** The value the cycle opened with; null or absent: N − 1. */
  reverseAboveTenths?: number | null
  /** What the cycle opened with; absent: false. */
  reverseOnPrice?: boolean
  createdAt: string
}
export type NewIbCycle = Omit<IbCycleRow, 'id' | 'createdAt'>
export interface IbCycleRepo {
  /** Ascending seq. */
  listForRun(runId: number): Promise<IbCycleRow[]>
  latest(runId: number): Promise<IbCycleRow | null>
  /** Rejects a duplicate (runId, seq). */
  open(cycle: NewIbCycle): Promise<number>
}

/** A change of the reverse settings made inside a cycle, from `effectiveOn` on: the threshold (null is N − 1 again) and the price trigger. */
export interface IbReverseChangeRow {
  id: number; runId: number; cycleId: number; effectiveOn: ISODate; reverseAboveTenths: number | null; reverseOnPrice: boolean; createdAt: string
}
export type NewIbReverseChange = Pick<IbReverseChangeRow, 'runId' | 'cycleId' | 'effectiveOn' | 'reverseAboveTenths' | 'reverseOnPrice'>
/** The cycle's rows dated on or after `from` are replaced by `rows` (each dated on or after `from`). */
export interface IbReverseRewrite { runId: number; cycleId: number; from: ISODate; rows: NewIbReverseChange[] }
export interface IbReverseChangeRepo {
  /** Every change row of the run, ascending cycle id, then effective day (then id). */
  listForRun(runId: number): Promise<IbReverseChangeRow[]>
  /**
   * One transaction: deletes the run's row of `cycleId` dated `effectiveOn` and, when one was deleted, writes ib_runs.reverse_above_tenths = runTenths
   * and ib_runs.reverse_on_price = runOnPrice. False (nothing written) when there was no such row.
   */
  takeBack(runId: number, cycleId: number, effectiveOn: ISODate, runTenths: number | null, runOnPrice: boolean): Promise<boolean>
}

export interface IbRepos {
  ibRunRepo: IbRunRepo; ibCycleRepo: IbCycleRepo; ibFillRepo: IbFillRepo; ibCorrectionRepo: IbCorrectionRepo
  ibHoldRepo: IbHoldRepo; ibRefPriceRepo: IbRefPriceRepo; ibDayLogRepo: IbDayLogRepo; ibSettledDayRepo: IbSettledDayRepo; ibSettleRepo: IbSettleRepo
  ibPendingRepo: IbPendingRepo; ibDayNoticeRepo: IbDayNoticeRepo; ibReverseChangeRepo: IbReverseChangeRepo
  ibDayPlanRepo: IbDayPlanRepo; ibDayCancelRepo: IbDayCancelRepo
}
