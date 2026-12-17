import { describe, expect, it } from 'bun:test'
import { renderIbOrders } from '@st/telegram/ib'
import { bookedTakeProfitShares, earlyOf, ordersViewOf } from '../src/domain/ib/day-log'
import type { IbEarlyView } from '../src/domain/ib/assumed-views'
import type { IbCycleRow, IbRunRow } from '../src/domain/ib/repo-types'
import type { IbPlanView } from '../src/domain/ib/view'

const run = { id: 7, name: 'Soxl', ticker: 'SOXL' } as IbRunRow
const cycle = { seq: 1, splits: 20 } as IbCycleRow
const tp = { side: 'sell' as const, type: 'limit' as const, kind: 'take-profit', price: '115000', shares: 74, remarks: [] }
const SEEN = { by: 'candle' as const, at: '2026-12-09T15:00:00.000Z', session: 'regular' as const }
const LINE = "Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell."

const entry = (why: IbEarlyView['why']): IbEarlyView => ({ date: '2026-12-09', order: tp, seen: SEEN, place: 'before-close', why })

function plan(entries: IbEarlyView[], takeProfitBooked: boolean): IbPlanView {
  return {
    date: '2026-12-09', provisional: false, blocked: null, kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null, t: '11.000', starPpm: null, starPrice: null,
    ref: { price: 310_000n, source: 'premarket' }, lastClose: 310_000n, shares: 98, avg: 315_000n, cashCents: 100_000, orders: [], warnings: [],
    assumedSplits: [], splitMismatches: [], assumedDays: [], early: entries, takeProfitBooked,
  } as unknown as IbPlanView
}

describe('a take-profit fill booked for the plan\'s day gives the booked line whatever the candles say', () => {
  it('no early entry at all: booked', () => {
    expect(earlyOf(plan([], true))).toEqual({ why: 'booked' })
    expect(ordersViewOf(run, cycle, plan([], true)).early).toEqual({ why: 'booked' })
  })

  it('an assumed or a misfit entry gives way to the booked fill', () => {
    expect(earlyOf(plan([entry('assumed')], true))).toEqual({ why: 'booked' })
    expect(earlyOf(plan([entry('misfit')], true))).toEqual({ why: 'booked' })
  })

  it('no booked fill and no entry: none', () => {
    expect(earlyOf(plan([], false))).toBeUndefined()
  })

  it('the orders message prints the line, in Korean without a placeholder', () => {
    const view = ordersViewOf(run, cycle, plan([], true))
    expect(renderIbOrders(view, 'en').join('\n').split('\n')).toContain(LINE)
    expect(renderIbOrders(view, 'ko').join('\n')).not.toContain('{')
  })

  it('bookedTakeProfitShares sums the take-profit fills of the day only', () => {
    const fills = [
      { orderKind: 'take-profit', filledOn: '2026-12-09', shares: 3 }, { orderKind: 'take-profit', filledOn: '2026-12-09', shares: 2 },
      { orderKind: 'take-profit', filledOn: '2026-12-08', shares: 7 }, { orderKind: 'quarter', filledOn: '2026-12-09', shares: 4 },
      { orderKind: null, filledOn: '2026-12-09', shares: 1 },
    ] as const
    expect(bookedTakeProfitShares(fills, '2026-12-09')).toBe(5)
    expect(bookedTakeProfitShares(fills, '2026-12-10')).toBe(0)
  })

  it('the booked shares ride on the booked entry', () => {
    expect(earlyOf(plan([], true), 74)).toEqual({ why: 'booked', shares: 74 })
    expect(earlyOf(plan([], true), 0)).toEqual({ why: 'booked' })
    expect(earlyOf(plan([], true))).toEqual({ why: 'booked' })
    expect(ordersViewOf(run, cycle, plan([], true), false, false, 74).early).toEqual({ why: 'booked', shares: 74 })
  })
})
