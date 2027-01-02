import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { IB_TODAY, silence } from './ib-day-fixture'
import { secondSetup, type SecondSetup } from './ib-second-list-fixture'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const day = (s: SecondSetup) => s.req('GET', `/api/ib/runs/${s.runId}/cycles/1/days/${IB_TODAY}`)
const shares = (orders: { shares: number }[]) => orders.map((o) => o.shares).sort((a, b) => a - b)
const stored = async (s: SecondSetup) => (await s.full()).flatMap((p) => ordersOf(p.ordersJson)!)

describe('the cancelled lists of an opened day', () => {
  test('none for a day with one list, and none while the day is only marked', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    expect((await day(s)).body.voided).toEqual([])
    await s.recorded()
    await s.slot('10:45')
    const marked = (await day(s)).body
    expect([marked.fixed.cancelled.cause, marked.voided]).toEqual(['split', []])
  })

  test('one entry per voiding, newest first, with when it was fixed and its orders', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    const first = shares(await stored(s))
    await s.recorded()
    await s.slot('10:45')
    s.at('11:00')
    await s.resume()
    const second = shares(await stored(s))
    expect(second).not.toEqual(first)

    const once = (await day(s)).body
    expect(once.voided.map((v: any) => [v.n, v.fixedAt, shares(v.orders)])).toEqual([[1, s.atEpoch('04:31'), first]])
    expect(typeof once.voided[0].orders[0].price).toBe('string')
    expect(once.fixed.cancelled).toBeNull()

    await s.amended(3, 33_333n)
    await s.slot('11:30')
    s.at('12:00')
    await s.resume()
    const twice = (await day(s)).body.voided
    expect(twice.map((v: any) => [v.n, v.fixedAt])).toEqual([[2, s.atEpoch('11:00')], [1, s.atEpoch('04:31')]])
    expect(shares(twice[0].orders)).toEqual(second)
  })
})
