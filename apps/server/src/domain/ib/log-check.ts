import { ibReplay } from '@st/strategies/infinite-buying'
import { assumption, type IbAssumption } from './assumed'
import { assumedForPlan } from './assumed-views'
import { endsOnAssumption } from './cycles'
import { cycleOfLog, planDto, type IbPlanDto } from './day-log'
import type { IbParts } from './load'
import { orderDto, sameOrders } from './order-wire'
import type { IbDayLogRow, IbRefPriceRow } from './repo-types'
import { sliceOf } from './slice'
import { assumedSplitViews } from './split-views'
import { planView, type IbPlanView } from './view'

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

// The price the log row was sent with, when it came from the store; a provisional one was only the last close of that day.
function loggedRef(state: any, ticker: string, tradeDate: string): IbRefPriceRow | null {
  const { price, source } = state?.ref ?? {}
  if ((source !== 'premarket' && source !== 'last-close') || typeof price !== 'string' || !/^\d+$/.test(price)) return null
  return { ticker, tradeDate, price: BigInt(price), source }
}

// Of what is assumed now, the part the plan of `day` stands on: what is dated before it.
const assumedBefore = (a: IbAssumption, day: string): IbAssumption => ({
  days: a.days.filter((d) => d.date < day), notCountedYet: a.notCountedYet !== null && a.notCountedYet < day ? a.notCountedYet : null,
})

/**
 * Replays the day of a log row in the cycle that holds it, with the fills, corrections, holds and closes stored now and the fills assumed now,
 * and compares the result with the row. The run is taken as active: whether the day was held comes from the holds, not from the status the run
 * has today. Reads only.
 * The plan of now carries the assumed days it stands on (`assumedBefore`), so that it is complete; they are not compared.
 * It expects no split from the calendar: a logged row is read again as it was, and the calendar is not part of what a log row is checked against.
 */
export function checkLog(row: IbDayLogRow, parts: IbParts, storedRef: IbRefPriceRow | null): IbLogCheck {
  const cycle = cycleOfLog(parts.cycles, row.tradeDate)
  if (!cycle) throw new Error(`ib run ${parts.run.id} has no cycle`)
  const logged = JSON.parse(row.stateJson)
  const morning = ibReplay({ ...sliceOf(parts, cycle), target: row.tradeDate })
  const ref = storedRef ?? loggedRef(logged, parts.run.ticker, row.tradeDate)
  // As `ensureCycle` reads it: an end that rests on an assumption is waiting to be settled, not short of funds.
  const waiting = morning.kind === 'cycle-ended' && endsOnAssumption(parts, cycle, morning.date)
  const now = planView({
    run: { ...parts.run, status: 'active' }, cycle, morning, storedRef: ref, waiting, assumedSplits: assumedSplitViews(parts, cycle),
    ...assumedForPlan(assumedBefore(assumption(parts, cycle), row.tradeDate), row.tradeDate), expectedSplit: null,
  })
  const nowState = planDto(now)
  const fields = FIELDS.map((field) => ({ field, logged: text(logged, field), now: text(nowState, field) })).filter((f) => f.logged !== f.now)
  const ordersChanged = !sameOrders(JSON.parse(row.ordersJson), now.orders.map(orderDto))
  return { same: fields.length === 0 && !ordersChanged, fields, ordersChanged, now }
}
