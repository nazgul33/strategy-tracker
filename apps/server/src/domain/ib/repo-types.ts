import type { ISODate } from '@st/core'
import type { IbSettings, IbSplits } from '@st/strategies/infinite-buying'
import type { RunStatus } from '../repo-types'
import type { SharedRunRow } from '../vr/repo-types'

export type IbHoldReason = 'owner' | 'split-suspected' | 'no-data'

export interface IbRunRow extends SharedRunRow, IbSettings {
  holdReason: 'split-suspected' | null
  /** The first day the run may assume fills for; null: it assumes none. */
  assumeFrom: ISODate | null
}
export interface NewIbRun extends IbSettings { ticker: string; name: string; costPpm: number; startDate: ISODate }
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
  /** Only a run that has an ib_runs row; the status and the hold reason are written together. */
  updateStatus(id: number, status: RunStatus, holdReason: 'split-suspected' | null): Promise<void>
  /** One transaction: ib_runs, strategy_runs.cost_ppm and the cost_ppm of the run's latest cycle; no earlier cycle changes. */
  updateSettings(id: number, s: IbSettings, costPpm: number): Promise<void>
}

export interface IbCycleRow {
  id: number; runId: number; seq: number; startDate: ISODate; poolCents: number; surplusCents: number
  splits: IbSplits; volatilityPpm: number; costPpm: number
  /** The highest ib_fills.id of the run when the cycle opened, 0 for none. */
  openFillId: number
  createdAt: string
}
export type NewIbCycle = Omit<IbCycleRow, 'id' | 'createdAt'>
export interface IbCycleRepo {
  /** Ascending seq. */
  listForRun(runId: number): Promise<IbCycleRow[]>
  latest(runId: number): Promise<IbCycleRow | null>
  /** Rejects a duplicate (runId, seq). */
  open(cycle: NewIbCycle): Promise<number>
  deleteById(runId: number, id: number): Promise<void>
}

export interface IbFillRow {
  id: number; runId: number; side: 'buy' | 'sell'; shares: number; price: bigint; fee: number; filledOn: ISODate
  source: 'manual' | 'capture' | 'assumed'; orderKind: string | null
  /** The price of the order the fill answers, null when it is not known. */
  orderPrice: bigint | null
  createdAt: string
}
export type NewIbFill = Omit<IbFillRow, 'id' | 'createdAt'>
/** An edit never changes orderPrice, and changes the source only of an assumed fill, which becomes manual. */
export type IbFillPatch = Pick<IbFillRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn' | 'orderKind'>
export interface IbFillRepo {
  /** Ascending filledOn, then id. */
  listForRun(runId: number): Promise<IbFillRow[]>
  get(runId: number, id: number): Promise<IbFillRow | null>
  insert(f: NewIbFill): Promise<number>
  update(runId: number, id: number, patch: IbFillPatch): Promise<void>
  deleteById(runId: number, id: number): Promise<void>
}

export interface IbCorrectionRow {
  id: number; runId: number; kind: 'split' | 'manual' | 'none' | 'cash'; effectiveOn: ISODate
  ratioNum: number | null; ratioDen: number | null; shares: number | null; avgPrice: bigint | null; amountCents: number | null
  note: string | null; createdAt: string
}
export type NewIbCorrection = Omit<IbCorrectionRow, 'id' | 'createdAt'>
export interface IbCorrectionRepo {
  /** Ascending effectiveOn, then id. */
  listForRun(runId: number): Promise<IbCorrectionRow[]>
  insert(c: NewIbCorrection): Promise<number>
  deleteById(runId: number, id: number): Promise<void>
}

export interface IbHoldRow { id: number; runId: number; fromDate: ISODate; toDate: ISODate | null; reason: IbHoldReason }
export interface IbHoldRepo {
  /** Ascending fromDate, then id. */
  listForRun(runId: number): Promise<IbHoldRow[]>
  insert(h: Omit<IbHoldRow, 'id'>): Promise<number>
  /** Sets toDate on every row of the run where it is null; the row count. */
  closeOpen(runId: number, toDate: ISODate): Promise<number>
}

export interface IbRefPriceRow { ticker: string; tradeDate: ISODate; price: bigint; source: 'premarket' | 'last-close' }
export interface IbRefPriceRepo {
  get(ticker: string, tradeDate: ISODate): Promise<IbRefPriceRow | null>
  /** The stored row, whichever writer won; the ticker is normalised with normTicker. */
  insertIfAbsent(row: IbRefPriceRow): Promise<IbRefPriceRow>
}

export type IbLogKind = 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused'
export interface IbDayLogRow {
  id: number; runId: number; tradeDate: ISODate; kind: IbLogKind
  stateJson: string; ordersJson: string; explainJson: string; engineVersion: number; createdAt: string
}
export type NewIbDayLog = Omit<IbDayLogRow, 'id' | 'createdAt'>
/** What the assumption reads of a morning or resend row: the orders as text and the cycle number of its state, null when the state has none. */
export interface IbSentRow { id: number; tradeDate: ISODate; ordersJson: string; cycleSeq: number | null }
export interface IbDayLogRepo {
  insert(row: NewIbDayLog): Promise<number>
  get(runId: number, id: number): Promise<IbDayLogRow | null>
  /** Descending id; every row of the run when `before` is null. */
  listBefore(runId: number, before: number | null, limit: number): Promise<IbDayLogRow[]>
  latestForDate(runId: number, tradeDate: ISODate, kinds: readonly IbLogKind[]): Promise<IbDayLogRow | null>
  /**
   * Rows of kind morning or resend with tradeDate on or after `from`, ascending id, without the state and the explanation.
   * `cycleSeq` is the integer `cycleSeq` of the row's state; null when the state is not JSON, has no such integer, or holds another kind of value.
   */
  listSent(runId: number, from: ISODate): Promise<IbSentRow[]>
}

export type IbSettledHow = 'assumed' | 'manual' | 'capture' | 'fill'
export interface IbSettledDayRow { runId: number; tradeDate: ISODate; how: IbSettledHow; createdAt: string }
export interface IbSettledDayRepo {
  /** Ascending tradeDate. */
  listForRun(runId: number): Promise<IbSettledDayRow[]>
  /** Marks the day; a mark that is already there is kept as it is. */
  mark(runId: number, tradeDate: ISODate, how: IbSettledHow): Promise<void>
  /**
   * One transaction: the fills, then a mark for each day (an existing mark is kept). The new fill ids, in the order given.
   * Every fill must be a fill of run `runId`: one that carries another run's id throws before anything is written.
   */
  settle(runId: number, days: { tradeDate: ISODate; how: IbSettledHow }[], fills: NewIbFill[]): Promise<number[]>
}

export interface IbRepos {
  ibRunRepo: IbRunRepo; ibCycleRepo: IbCycleRepo; ibFillRepo: IbFillRepo; ibCorrectionRepo: IbCorrectionRepo
  ibHoldRepo: IbHoldRepo; ibRefPriceRepo: IbRefPriceRepo; ibDayLogRepo: IbDayLogRepo; ibSettledDayRepo: IbSettledDayRepo
}
