import { ibReplay, reverseFits, scheduleFixedOn, type IbOrder } from '@st/strategies/infinite-buying'
import { utcStampDate } from '../../db/utc-stamp'
import { assumption, type IbAssumption } from './assumed'
import { endsOnAssumption, waitingClose } from './cycles'
import { cycleOfLog, planDto, type IbPlanDto } from './day-log'
import { splitOrders } from './day-plan'
import type { IbExpectedSplit } from './expected-split'
import { isDayHoldOf, type IbParts } from './load'
import { loggedSeq } from './log-light'
import { orderDto, sameOrders } from './order-wire'
import type { IbDayLogRow, IbRefPriceRow } from './repo-types'
import { isSentKind } from './sent-orders'
import { sliceOf } from './slice'
import type { IbSplitBlock } from './split-block'
import { planFor, type IbPlanView } from './view'

export interface IbLogFieldDiff { field: string; logged: string; now: string }
export interface IbLogCheck { same: boolean; fields: IbLogFieldDiff[]; ordersChanged: boolean; now: IbPlanView }
export interface IbLogCheckDto { same: boolean; fields: IbLogFieldDiff[]; ordersChanged: boolean; now: IbPlanDto }

export const checkDto = (c: IbLogCheck): IbLogCheckDto => ({ ...c, now: planDto(c.now) })

const FIELDS = ['kind', 'mode', 'reverseDay', 't', 'shares', 'avg', 'cashCents', 'starPrice', 'ref.price', 'lastClose'] as const

// Both sides are in wire form: numbers and decimal strings alike read as text, and a missing value as an empty string.
function text(state: unknown, path: string): string {
  let v: any = state
  for (const k of path.split('.')) v = v?.[k]
  return v === null || v === undefined ? '' : String(v)
}

// The price the log row was sent with, when it came from the store; a provisional one was only the last close of that day and is replayed from
// the last close (`lastCloseStands`). A row logged before G1 with `last-close` is replayed as a stored price, which the engine plans the same orders from. A price of 0
// (a state edited by hand) is no reference: the engine refuses one.
function loggedRef(state: any, ticker: string, tradeDate: string): IbRefPriceRow | null {
  const { price, source } = state?.ref ?? {}
  if ((source !== 'premarket' && source !== 'regular' && source !== 'last-close') || typeof price !== 'string' || !/^\d+$/.test(price) || BigInt(price) <= 0n) return null
  return { ticker, tradeDate, price: BigInt(price), source: source === 'regular' ? 'regular' : 'premarket', pricedAt: null }
}

// The calendar entry a row was blocked by, as the row's state holds it; none for a row that was not blocked by one, or whose state does not hold it.
function loggedExpectedSplit(state: any): IbExpectedSplit | null {
  const e = state?.blocked === 'split-expected' ? state.expectedSplit : null
  const part = (v: unknown): v is number | null => v === null || Number.isInteger(v)
  if (typeof e !== 'object' || e === null || !Number.isInteger(e.entryId) || typeof e.effectiveOn !== 'string' || typeof e.ratioText !== 'string' || !part(e.numerator) || !part(e.denominator)) return null
  return { entryId: e.entryId, effectiveOn: e.effectiveOn, numerator: e.numerator, denominator: e.denominator, ratioText: e.ratioText }
}

/**
 * The block a logged row's state holds when its `blocked` is `split-merge`, `split-books`, `split-jump` or `price-old-terms` (the prices of the
 * last two are decimal strings and come back as bigints); null for any other row, a block of another kind than the blocked state and a block
 * that cannot be read.
 */
export function loggedSplitBlock(state: unknown): IbSplitBlock | null {
  const s = state as { blocked?: unknown; splitBlock?: any } | null
  const b = s?.splitBlock
  if (typeof s?.blocked !== 'string' || typeof b !== 'object' || b === null || s.blocked !== (b.kind === 'price-old-terms' ? b.kind : `split-${b.kind}`)) return null
  const whole = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0
  const day = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  const price = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v) && BigInt(v) > 0n
  if (!whole(b.ratioNum) || !whole(b.ratioDen)) return null
  if (b.kind === 'merge') return day(b.ownerOn) && day(b.providerOn) ? { kind: 'merge', ownerOn: b.ownerOn, providerOn: b.providerOn, ratioNum: b.ratioNum, ratioDen: b.ratioDen } : null
  if (b.kind === 'books') return day(b.effectiveOn) && typeof b.fault === 'string' ? { kind: 'books', effectiveOn: b.effectiveOn, ratioNum: b.ratioNum, ratioDen: b.ratioDen, fault: b.fault } : null
  if (b.kind === 'jump') return price(b.lastClose) && price(b.price) ? { kind: 'jump', ...(day(b.effectiveOn) ? { effectiveOn: b.effectiveOn } : {}), ratioNum: b.ratioNum, ratioDen: b.ratioDen, lastClose: BigInt(b.lastClose), price: BigInt(b.price) } : null
  if (b.kind === 'price-old-terms') return day(b.effectiveOn) && price(b.lastClose) && price(b.price) ? { kind: 'price-old-terms', effectiveOn: b.effectiveOn, ratioNum: b.ratioNum, ratioDen: b.ratioDen, lastClose: BigInt(b.lastClose), price: BigInt(b.price) } : null
  return null
}

// The orders of `orders` that a row's message carried: those of the part it names, all of them for `both` and for a row that names none.
const carriedBy = (parts: IbDayLogRow['parts'], orders: IbOrder[]): IbOrder[] => (parts === 'limit' || parts === 'close' ? splitOrders(orders)[parts] : orders)

// Of what is assumed now, the part the plan of `day` stands on: what is dated before it.
const assumedBefore = (a: IbAssumption, day: string): IbAssumption => ({
  days: a.days.filter((d) => d.date < day), notCountedYet: a.notCountedYet !== null && a.notCountedYet < day ? a.notCountedYet : null,
  early: a.early.filter((e) => e.date < day), closePending: null, takeProfitBookedOn: false,
})

/**
 * Replays the day of a log row in the cycle that holds it, with the fills, corrections, holds and closes stored now and the fills assumed now,
 * and compares the result with the row (of the orders, those of the parts the row carried: `carriedBy`). The run is taken as active: whether the day was held comes from the holds, not from the status the run
 * has today. Reads only.
 * A row is judged by the reference it was sent with, as its state holds it: the day's stored reference is not read, because it can be stored
 * after a row was sent on the last close (a row whose state says `provisional-close`, or holds no usable price, is replayed from the last close;
 * a row blocked `no-price` has no orders and its replay has none).
 * The plan of now carries the assumed days and splits it stands on (`assumedBefore`, and the splits dated on or before the row's day), so that it is complete; they are not compared.
 * The calendar is not read: a row that was blocked by an expected split is read again with the entry its state holds (it is checked as it
 * was, whatever became of the entry since), and any other row with none. A row blocked by a split block is read again with the block its
 * state holds (`loggedSplitBlock`), and any other row with none: the block is not worked out from the splits stored now.
 */
export function checkLog(row: IbDayLogRow, parts: IbParts): IbLogCheck {
  const cycle = cycleOfLog(parts.cycles, { tradeDate: row.tradeDate, cycleSeq: loggedSeq(row.stateJson) })
  if (!cycle) throw new Error(`ib run ${parts.run.id} has no cycle`)
  const logged = JSON.parse(row.stateJson)
  // A row is checked without the holds of its own day that were put after it was written. A skipped row: the day hold, as the row was written
  // with the plan read before it. A sent row of a cancelled day, or of a list a newer one replaced (written before the day's live parts, or on
  // a voided day with none): every hold from that day (the cancel puts the day hold, and a pause its own hold with it), as no orders are sent on
  // a held day.
  const voided = parts.voidedDays?.find((d) => d.tradeDate === row.tradeDate)
  const replaced = voided !== undefined && (voided.liveSince === null || utcStampDate(row.createdAt).getTime() / 1000 < voided.liveSince)
  const cancelledSend = isSentKind(row.kind) && (replaced || parts.cancelled.includes(row.tradeDate))
  const putAfter = (h: IbParts['holds'][number]): boolean => (cancelledSend ? h.fromDate === row.tradeDate : row.kind === 'skipped' && isDayHoldOf(h, row.tradeDate))
  const slice = sliceOf({ ...parts, holds: parts.holds.filter((h) => !putAfter(h)) }, cycle)
  // A row is judged by the rules it was written with: the threshold and the price trigger its state records. A row without one (written before it was recorded)
  // is read with the schedule stored now, and so is a row whose recorded value does not fit the cycle's splits (a state edited by hand).
  const recorded: unknown = logged?.reverseAboveTenths
  const replayed = Number.isInteger(recorded) && reverseFits(recorded as number, cycle.splits)
    ? { ...slice, cycle: { ...slice.cycle, reverse: scheduleFixedOn(slice.cycle.reverse, row.tradeDate, recorded as number, logged?.reverseOnPrice === true) } }
    : slice
  const morning = ibReplay({ ...replayed, target: row.tradeDate })
  const ref = loggedRef(logged, parts.run.ticker, row.tradeDate)
  // As `ensureCycle` reads it: an end that rests on an assumption is waiting to be settled, not short of funds.
  const waiting = morning.kind === 'cycle-ended' && endsOnAssumption(parts, cycle, morning.date)
  const planned = planFor(parts, cycle, morning, {
    run: { ...parts.run, status: 'active' }, storedRef: ref, waiting, waitingClose: waiting ? waitingClose(parts, cycle, morning.date) : null,
    expectedSplit: loggedExpectedSplit(logged), splitBlock: loggedSplitBlock(logged), ...(logged?.blocked === 'no-price' ? {} : { lastCloseStands: true }),
    assumed: { days: assumedBefore(assumption(parts, cycle), row.tradeDate), on: row.tradeDate },
  })
  // A split dated after the row's day is not in that morning's books.
  const now = { ...planned, assumedSplits: planned.assumedSplits.filter((s) => s.effectiveOn <= row.tradeDate) }
  const nowState = planDto(now)
  const fields = FIELDS.map((field) => ({ field, logged: text(logged, field), now: text(nowState, field) })).filter((f) => f.logged !== f.now)
  const ordersChanged = !sameOrders(JSON.parse(row.ordersJson), carriedBy(row.parts, now.orders).map(orderDto))
  return { same: fields.length === 0 && !ordersChanged, fields, ordersChanged, now }
}
