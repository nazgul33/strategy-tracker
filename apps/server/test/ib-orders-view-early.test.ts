import { describe, expect, it } from 'bun:test'
import { ordersViewOf } from '../src/domain/ib/day-log'
import type { IbEarlyView } from '../src/domain/ib/assumed-views'
import type { IbCycleRow, IbRunRow } from '../src/domain/ib/repo-types'
import type { IbPlanView } from '../src/domain/ib/view'

const run = { id: 7, name: 'Soxl', ticker: 'SOXL' } as IbRunRow
const cycle = { seq: 1, splits: 20 } as IbCycleRow
const tp = { side: 'sell' as const, type: 'limit' as const, kind: 'take-profit', price: '115000', shares: 74, remarks: [] }
const SEEN = { by: 'candle' as const, at: '2026-12-09T15:00:00.000Z', session: 'regular' as const }

const early = (date: string, why: IbEarlyView['why']): IbEarlyView => ({ date, order: tp, seen: SEEN, place: 'before-close', why })

function plan(entries: IbEarlyView[], date = '2026-12-09'): IbPlanView {
  return {
    date, provisional: false, blocked: null, kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null, t: '11.000', starPpm: null, starPrice: null,
    ref: { price: 310_000n, source: 'premarket' }, lastClose: 310_000n, shares: 98, avg: 315_000n, cashCents: 100_000, orders: [], warnings: [],
    assumedSplits: [], splitMismatches: [], assumedDays: [], early: entries,
  } as unknown as IbPlanView
}

describe('ordersViewOf hands the renderer the early entry of the plan\'s own day', () => {
  it('an assumed entry dated the plan\'s day: its order\'s shares and price and where it was seen', () => {
    expect(ordersViewOf(run, cycle, plan([early('2026-12-09', 'assumed')])).early).toEqual({
      why: 'assumed', shares: 74, price: 115_000n, at: SEEN.at, session: 'regular',
    })
  })

  it('a booked entry dated the plan\'s day', () => {
    expect(ordersViewOf(run, cycle, plan([early('2026-12-09', 'booked')])).early).toEqual({ why: 'booked' })
  })

  it('a misfit entry gives the misfit line; an entry of another day and no entry give none', () => {
    expect(ordersViewOf(run, cycle, plan([early('2026-12-09', 'misfit')])).early).toEqual({
      why: 'misfit', shares: 74, price: 115_000n, at: SEEN.at, session: 'regular',
    })
    expect(ordersViewOf(run, cycle, plan([early('2026-12-08', 'assumed')])).early).toBeUndefined()
    expect(ordersViewOf(run, cycle, plan([early('2026-12-08', 'assumed'), early('2026-12-09', 'assumed')])).early).toMatchObject({ why: 'assumed' })
    expect(ordersViewOf(run, cycle, plan([])).early).toBeUndefined()
  })
})
