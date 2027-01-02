// `dayCancel` of the IB run detail: what the page tells him to cancel of the order day's lists that a split voided.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { splitOrderText } from '@st/telegram/split-pause'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { IB_TODAY, ibFill, silence } from './ib-day-fixture'
import { secondSetup, type SecondSetup } from './ib-second-list-fixture'

interface Wire { side: 'buy' | 'sell'; type: 'loc' | 'limit' | 'market'; shares: number; price: string | null; then: null }

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const detail = async (s: SecondSetup) => {
  const res = await s.req('GET', `/api/ib/runs/${s.runId}`)
  expect(res.status).toBe(200)
  return res.body as { dayCancel: { orders: Wire[]; unreadable: boolean; replacesAt: string | null; same: boolean; fillToday: boolean } | null }
}
const dayCancel = async (s: SecondSetup) => (await detail(s)).dayCancel
const texts = (orders: Wire[]) => orders.map((o) => splitOrderText({ ...o, price: o.price === null ? null : BigInt(o.price) }, 'en'))
/** The orders of the live parts as the wire writes them. */
const live = async (s: SecondSetup): Promise<Wire[]> => (await s.full()).flatMap((p) => ordersOf(p.ordersJson)!)
  .map((o) => ({ side: o.side, type: o.type === 'moc' ? 'market' as const : o.type, shares: o.shares, price: o.price === null ? null : String(o.price), then: null }))
const sorted = (orders: Wire[]) => texts(orders).sort()

describe('a day a split voided', () => {
  test('the orders of the voided list, with nothing that replaces it', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    const first = await live(s)
    expect(first.length).toBeGreaterThan(0)
    await s.recorded()
    await s.slot('10:45')
    s.at('11:00')
    const got = await dayCancel(s)
    expect({ ...got, orders: sorted(got!.orders) }).toEqual({ orders: sorted(first), unreadable: false, replacesAt: null, same: false, fillToday: false })
    expect(got!.orders.every((o) => o.then === null)).toBe(true)
  })

  test.each(['booked', 'waiting'] as const)('fillToday: a fill of the day, %s', async (how) => {
    const s = await secondSetup()
    await s.voided()
    if (how === 'booked') await ibFill(s.f, s.runId, 'buy', 1, 50_000n, IB_TODAY)
    else {
      await s.f.repos.ibPendingRepo.insertMany([{
        runId: s.runId, captureId: 1, side: 'buy', shares: 1, price: 50_000n, fee: null, filledOn: IB_TODAY, dateRead: true,
        dupPrice: null, orderPrice: null,
      }])
    }
    expect((await dayCancel(s))!.fillToday).toBe(true)
  })

  test('a stored part that cannot be read: unreadable', async () => {
    const s = await secondSetup()
    await s.voided()
    for (const part of s.f.ib.plans) part.ordersJson = '{'
    expect(await dayCancel(s)).toEqual({ orders: [], unreadable: true, replacesAt: null, same: false, fillToday: false })
  })

  test('one of the two parts cannot be read: unreadable, and no order is named', async () => {
    const s = await secondSetup()
    await s.voided()
    s.f.ib.plans.find((p) => p.part === 'limit')!.ordersJson = '{'
    expect(await dayCancel(s)).toEqual({ orders: [], unreadable: true, replacesAt: null, same: false, fillToday: false })
  })

  test('a second list that never reached him, voided again: its orders and the first list\'s, as the pause message names them', async () => {
    const s = await secondSetup()
    await s.voided()
    const first = await live(s)
    const send = s.deps.send
    s.deps.send = async () => { throw new Error('chat down') }
    await s.resume()
    const second = await live(s)
    s.deps.send = send
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    const got = (await dayCancel(s))!
    expect(got.replacesAt).toBeNull()
    for (const line of [...texts(first), ...texts(second)]) expect(texts(got.orders)).toContain(line)
    for (const line of texts(got.orders)) expect(s.sent.at(-1)).toContain(line)
  })
})

describe('a day whose list was replaced', () => {
  const headOf = (s: SecondSetup) => s.sent.findLast((t) => t.startsWith('New orders for today'))!.split('\n')

  test('the time and the orders the head of the new list names', async () => {
    const s = await secondSetup()
    await s.voided()
    await s.resume()
    const got = (await dayCancel(s))!
    const [first, second] = headOf(s)
    expect(first).toEndWith(`They replace the list of ${got.replacesAt}.`)
    expect(second).toBe(`Cancel first, if they are still at the broker: ${texts(got.orders).join(', ')}.`)
    expect(got).toMatchObject({ unreadable: false, same: false, fillToday: false })
  })

  test('the replaced list cannot be read: unreadable, and no order is named', async () => {
    const s = await secondSetup()
    await s.voided()
    await s.resume()
    s.f.ib.plans.find((p) => p.voided && p.part === 'limit')!.ordersJson = '{'
    const got = (await dayCancel(s))!
    expect(got).toEqual({ orders: [], unreadable: true, replacesAt: got.replacesAt, same: false, fillToday: false })
    expect(got.replacesAt).toMatch(/^\d\d:\d\d$/)
  })

  test('"No split", the same orders again: same, and nothing to cancel', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    await s.split()
    await s.slot('10:45')
    s.at('11:00')
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })).status).toBe(201)
    const got = (await dayCancel(s))!
    expect(s.sent.at(-1)).toStartWith('Nothing changed')
    expect(got).toEqual({ orders: [], unreadable: false, replacesAt: got.replacesAt, same: true, fillToday: false })
    expect(got.replacesAt).toMatch(/^\d\d:\d\d$/)
  })
})

describe('"Split as assumed" on a day the split voided', () => {
  test('one press resumes the paused run and fixes the list that replaces the voided one', async () => {
    const s = await secondSetup()
    await s.voided()
    expect((await s.f.repos.ibRunRepo.get(s.runId))!.status).toBe('paused')
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'split', effectiveOn: IB_TODAY })
    expect(res).toMatchObject({ status: 201, body: { today: { kind: 'sent', same: false } } })
    expect((await s.f.repos.ibRunRepo.get(s.runId))!.status).toBe('active')
    const got = (await dayCancel(s))!
    expect(got.replacesAt).toMatch(/^\d\d:\d\d$/)
    expect(got.orders.length).toBeGreaterThan(0)
  })
})

describe('no dayCancel', () => {
  test('an ordinary day', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    expect(await dayCancel(s)).toBeNull()
  })

  test('after his own pause with nothing sent', async () => {
    const s = await secondSetup()
    s.at('04:00')
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'paused' })).status).toBe(200)
    s.at('11:00')
    expect(await dayCancel(s)).toBeNull()
  })

  test('after the close of the day', async () => {
    const s = await secondSetup()
    await s.voided()
    s.at('16:00')
    expect(await dayCancel(s)).toBeNull()
  })
})
