import type { IbAssumedDayLine, IbAssumedSplitLine } from './ib-assumed'

export interface IbOrderLine { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; remarks: string[] }
/**
 * The take-profit of the message's own day when the app already counts it: `assumed` (its price was reached in the stored candle starting at
 * `at`, an ISO instant, and the shares are assumed sold), `booked` (a fill is booked for it) or `misfit` (its price was reached but the sale
 * does not fit the books, so it is not counted).
 */
export type IbOrdersEarly = { why: 'assumed' | 'misfit'; shares: number; price: bigint; at: string; session: 'pre' | 'regular' | 'post' } | { why: 'booked'; shares?: number }
export interface IbOrdersView {
  runId: number; name: string; ticker: string; date: string; provisional: boolean; cycleSeq: number
  kind: 'first-buy' | 'first-half' | 'second-half' | 'reverse'; reverseDay: number; reverseEnteredOn: string | null; reverseReason: 't' | 'price' | null
  t: string; splits: number; starPpm: number | null; starPrice: bigint | null
  /** Set only when the plan's threshold is not N − 1: the mode line names it. */
  reverseAbove?: string
  ref: { price: bigint; source: 'premarket' | 'regular' | 'provisional-close' }; lastClose: bigint
  shares: number; avg: bigint | null; cashCents: number
  orders: IbOrderLine[]; warnings: string[]
  /** These orders replace orders sent earlier the same day: the message says so right after its head line. */
  replacesSent?: boolean
  /** The orders they replace were provisional (no pre-market price, the last close stood in): the line after the replace line says why. */
  replacesProvisional?: boolean
  /** The day's take-profit the app already counts as filled: said right after the head line (and the replace line). */
  early?: IbOrdersEarly
  /** The recorded splits the run has not answered: each is explained right after the head line. */
  assumedSplits: IbAssumedSplitLine[]
  /** The answers whose ratio is not the recorded one, oldest first: each gets a line right after the assumed-split lines. Absent for none. */
  splitMismatches?: IbSplitMismatchLine[]
  /** The days whose fills are assumed, oldest first: each is explained after the assumed splits. */
  assumedDays: IbAssumedDayLine[]
}
export interface IbSplitMismatchLine { effectiveOn: string; ratioNum: number; ratioDen: number; recordedNum: number; recordedDen: number }
export interface IbSplitHoldView {
  runId: number; name: string; ticker: string; prevDate: string | null; prevClose: bigint | null; lastDate: string | null; lastClose: bigint | null
  /** What raised the hold: `premarket` words the two prices as the last close and the day's pre-market price; absent reads as the two closes. */
  trigger?: 'closes' | 'missing' | 'premarket'
  /** The New York time (HH:MM) of the newest orders sent today, when there are some: the `premarket` message then tells the owner to cancel them. */
  sentAt?: string | null
  /** The day's newest orders message is a provisional row: the message ends with the line that says to cancel those orders. */
  provisional?: boolean
}
export interface IbStatusView {
  runId: number; ticker: string; shares: number; cashCents: number; kind: string | null; reverseDay: number; t: string | null
  /** The open assumed days of the run's latest cycle. */
  assumedDays: number
  /** The run's waiting screenshot rows. */
  waitingCount: number
  /** null: active. */
  paused: 'owner' | 'split' | null
}
