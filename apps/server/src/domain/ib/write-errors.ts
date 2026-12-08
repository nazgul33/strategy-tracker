import { DomainError, type ISODate } from '@st/core'
import type { IbAssumedFlag } from './assumed'

/** A day an accepted cycle end books as assumed, with its fills. */
export interface IbCycleEndBookDay { date: ISODate; fills: { side: 'buy' | 'sell'; kind: string; shares: number; price: bigint }[] }
export type IbCycleEndWhy = 'flagged' | 'wait-close' | 'sale-before-close' | 'rows-waiting'
/** A day before the end morning that cannot be booked, so that the end is refused. */
export interface IbCycleEndBlockedDay { date: ISODate; why: IbCycleEndWhy; flag?: IbAssumedFlag }

/**
 * The write ends cycle `seq` on the morning `endsOn` and was not accepted: `book` is what the accepted write books (ruling B's days), `token`
 * names that end (`endToken`) and `leaves` are the days orders were sent on past the end.
 */
export class IbCycleEndsError extends DomainError {
  constructor(readonly endsOn: ISODate, readonly seq: number, readonly book: IbCycleEndBookDay[], readonly token: string, readonly leaves: ISODate[]) {
    super('ib-cycle-ends')
  }
}

/** The write would end cycle `seq` on `endsOn`, but the days listed cannot be booked as assumed: refused whatever the request accepts. */
export class IbCycleEndBlockedError extends DomainError {
  constructor(readonly endsOn: ISODate, readonly seq: number, readonly days: IbCycleEndBlockedDay[]) {
    super('ib-cycle-end-blocked')
  }
}

export type IbSplitOthersCode = 'ib-split-breaks-run' | 'ib-split-in-use' | 'ib-split-ends-other-run' | 'ib-split-merge-conflict'

/** A change of the ticker's recorded splits is refused because of other runs on the ticker: `runs` are their ids, ascending. */
export class IbSplitOthersError extends DomainError {
  constructor(code: IbSplitOthersCode, readonly runs: number[]) {
    super(code)
  }
}

/** A write dated after the day the run was closed (`closedOn`) is refused. */
export class IbClosedAfterError extends DomainError {
  constructor(readonly closedOn: ISODate) {
    super('ib-run-closed-after')
  }
}

/** The run's answer to a split of the entered day, as the entry names it to the owner. */
export interface IbExistingAnswer {
  id: number; kind: 'split' | 'manual' | 'none'; effectiveOn: ISODate; ratioNum: number | null; ratioDen: number | null
  shares: number | null; avgPrice: bigint | null; amountCents: number | null
}

/** An owner's split was entered on a day the run answered already: the owner repeats the entry with `replaceAnswer` set to the answer's id. */
export class IbAnswerExistsError extends DomainError {
  constructor(readonly answer: IbExistingAnswer) {
    super('ib-split-answer-exists')
  }
}

/** An owner's split is dated before `earliest`, the first day a current cycle of a run on the ticker has a fill (`earliestSplitDay`). */
export class IbSplitTooEarlyError extends DomainError {
  constructor(readonly earliest: ISODate) {
    super('ib-split-before-fills')
  }
}

/** A take-profit sale the write would book stops counting as assumed on these days (thrown from the early-sale check). */
export class IbEarlyLostError extends DomainError {
  constructor(readonly dates: ISODate[]) {
    super('ib-early-sale-lost')
  }
}

/**
 * What the owner accepted in the request. `acceptCycleEnd`: a token (HTTP, Telegram, web) or `true` (in-process tests only: accepts any end).
 * `acceptCycleEndOn`: the day "Confirm all"'s warning named. `acceptEarlyLoss` counts only when it is exactly `true`.
 */
export interface IbWriteAccept { acceptCycleEnd?: true | string; acceptEarlyLoss?: boolean; acceptCycleEndOn?: ISODate }

const TOKEN = /^[0-9a-f]{12}$/
const isDate = (v: unknown): v is ISODate => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const t = Date.parse(`${v}T00:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v
}

/** The accepts of a request body: a token only as 12 lowercase hex characters (a bare `true` is not one), a day only as a date; a body that is not an object accepts nothing. */
export function readAccept(body: unknown): IbWriteAccept {
  if (body === null || typeof body !== 'object') return {}
  const b = body as { acceptCycleEnd?: unknown; acceptEarlyLoss?: unknown; acceptCycleEndOn?: unknown }
  return {
    ...(typeof b.acceptCycleEnd === 'string' && TOKEN.test(b.acceptCycleEnd) ? { acceptCycleEnd: b.acceptCycleEnd } : {}),
    ...(b.acceptEarlyLoss === true ? { acceptEarlyLoss: true } : {}),
    ...(isDate(b.acceptCycleEndOn) ? { acceptCycleEndOn: b.acceptCycleEndOn } : {}),
  }
}
