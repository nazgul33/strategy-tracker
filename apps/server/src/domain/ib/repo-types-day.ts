import type { ISODate } from '@st/core'

export type IbHoldReason = 'owner' | 'split-suspected' | 'no-data'

export type IbSplitTrigger = 'closes' | 'missing' | 'premarket'
/** What raised a split hold: the two prices compared as compared (myriadths), null for a close that is missing. */
export interface IbHoldEvidence { splitTrigger: IbSplitTrigger; priceBefore: bigint | null; priceAfter: bigint | null }
/** The evidence is null or absent on every hold that is not a split hold and on every hold stored before it was kept. */
export interface IbHoldRow {
  id: number; runId: number; fromDate: ISODate; toDate: ISODate | null; reason: IbHoldReason
  splitTrigger?: IbSplitTrigger | null; priceBefore?: bigint | null; priceAfter?: bigint | null
}
export interface IbHoldRepo {
  /** Ascending fromDate, then id. */
  listForRun(runId: number): Promise<IbHoldRow[]>
  insert(h: Omit<IbHoldRow, 'id'>): Promise<number>
  /** Sets toDate on every row of the run where it is null; the row count. */
  closeOpen(runId: number, toDate: ISODate): Promise<number>
  /** Deletes the run's rows of reason 'no-data' whose from_date is `day`; the row count. */
  removeDayHold(runId: number, day: ISODate): Promise<number>
}

export interface IbRefPriceRow {
  ticker: string; tradeDate: ISODate; price: bigint; source: 'premarket' | 'regular'
  /** When the price was the market's, in epoch seconds; null when it was not kept. */
  pricedAt: number | null
}
export interface IbRefPriceRepo {
  get(ticker: string, tradeDate: ISODate): Promise<IbRefPriceRow | null>
  /** The stored row, whichever writer won; `inserted`: this call's insert wrote it. The ticker is normalised with normTicker. */
  insertIfAbsent(row: Omit<IbRefPriceRow, 'pricedAt'> & { pricedAt?: number | null }): Promise<{ row: IbRefPriceRow; inserted: boolean }>
  /** Deletes the row of the ticker and day, if there is one: the price was found to be in the terms from before a split (`dropOldTermsPrice`). */
  remove(ticker: string, tradeDate: ISODate): Promise<void>
}

export type IbDayNoticeKind = 'take-profit' | 'settle-waiting' | 'split-fraction' | 'books-changed' | 'market-open' | 'old-price'
/** What the owner was told about a run on a day, kept only when the message was recorded, so that it is told once. */
export interface IbDayNoticeRepo {
  has(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind): Promise<boolean>
  /** The mark with the price the told line named (null: none was kept), null for no mark. */
  get(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind): Promise<{ price: bigint | null } | null>
  /** Keeps that the owner was told, and the price told when the line names one; a second call for the same run, day and kind changes nothing and is no error. */
  put(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind, price?: bigint | null): Promise<void>
  /** Forgets that the owner was told; no row is no error. */
  remove(runId: number, tradeDate: ISODate, kind: IbDayNoticeKind): Promise<void>
}
