import { DomainError, isIsoDate, type ISODate } from '@st/core'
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
  /** `later`: the stored ids of the fills a `rebookLater` write moves into the next cycle, ascending; empty for any other write. */
  constructor(
    readonly endsOn: ISODate, readonly seq: number, readonly book: IbCycleEndBookDay[], readonly token: string, readonly leaves: ISODate[], readonly later: number[] = [],
  ) {
    super('ib-cycle-ends')
  }
}

/** The write would end cycle `seq` on `endsOn`, but the days listed cannot be booked as assumed: refused whatever the request accepts. */
export class IbCycleEndBlockedError extends DomainError {
  constructor(readonly endsOn: ISODate, readonly seq: number, readonly days: IbCycleEndBlockedDay[]) {
    super('ib-cycle-end-blocked')
  }
}

/**
 * The write would end the cycle on the morning `endsOn` while booked fills are dated on or after it. `later` are the stored ids of those fills,
 * ascending: what `rebookLater` moves into the next cycle.
 */
export class IbFillAfterEndError extends DomainError {
  /** Set by a typed fill's add, edit or delete: whether `rebookLater` can move `later` into the next cycle. Unset for any other write. */
  movable?: boolean
  constructor(readonly endsOn: ISODate, readonly later: number[]) {
    super('ib-fill-after-cycle-end')
  }
}

/** `rebookLater` would move fills that end the next cycle themselves, on the morning `endsOn`: nothing is written, the owner corrects step by step. */
export class IbRebookEndsNextError extends DomainError {
  constructor(readonly endsOn: ISODate) {
    super('ib-rebook-ends-next-cycle')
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
 * `acceptCycleEndOn`: the day "Confirm all"'s warning named. `acceptEarlyLoss` and `rebookLater` count only when exactly `true`.
 * `rebookLater`: a typed fill's add, edit or delete that would end the cycle before booked fills moves those fills into the next cycle (`rebookLaterFills`).
 */
export interface IbWriteAccept { acceptCycleEnd?: true | string; acceptEarlyLoss?: boolean; acceptCycleEndOn?: ISODate; rebookLater?: boolean }

const TOKEN = /^[0-9a-f]{12}$/
/** The accepts of a request body: a token only as 12 lowercase hex characters (a bare `true` is not one), a day only as a date; a body that is not an object accepts nothing. */
export function readAccept(body: unknown): IbWriteAccept {
  if (body === null || typeof body !== 'object') return {}
  const b = body as { acceptCycleEnd?: unknown; acceptEarlyLoss?: unknown; acceptCycleEndOn?: unknown; rebookLater?: unknown }
  return {
    ...(typeof b.acceptCycleEnd === 'string' && TOKEN.test(b.acceptCycleEnd) ? { acceptCycleEnd: b.acceptCycleEnd } : {}),
    ...(b.acceptEarlyLoss === true ? { acceptEarlyLoss: true } : {}),
    ...(b.rebookLater === true ? { rebookLater: true } : {}),
    ...(isIsoDate(b.acceptCycleEndOn) ? { acceptCycleEndOn: b.acceptCycleEndOn } : {}),
  }
}
