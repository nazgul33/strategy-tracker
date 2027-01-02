import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { assumption } from '../src/domain/ib/assumed'
import { loadIbParts } from '../src/domain/ib/load'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, ibFill, seedCloses, silence } from './ib-day-fixture'
import { HALVED } from './ib-split-pass-fixture'
import { NEW_LIST, secondSetup, type SecondSetup } from './ib-second-list-fixture'

const SENT = { kind: 'resumed', today: { kind: 'sent', same: false } } as const
const NEXT = '2026-12-09'
const changed = (s: SecondSetup) => s.sent.filter((text) => text.includes('no longer match the books'))

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** Sent at 04:31, voided at 10:45, a new list at 11:00. */
async function second() {
  const s = await secondSetup()
  await s.voided()
  expect(await s.resume()).toEqual(SENT)
  return s
}

const partsOn = async (s: SecondSetup, day: string = NEXT) => loadIbParts(await s.run(), s.f.repos, day)
const assumedOn = async (s: SecondSetup, day: string = NEXT) => {
  const parts = await partsOn(s, day)
  return assumption(parts, parts.cycles.at(-1)!)
}
const liveOrders = async (s: SecondSetup) => (await s.full()).flatMap((p) => ordersOf(p.ordersJson)!)

describe('after the second list', () => {
  test('a change of the books is told again', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    await ibFill(s.f, s.runId, 'buy', 3, 100_000n, IB_PREV)
    await s.slot('10:00')
    expect(changed(s)).toHaveLength(1)
    await s.recorded()
    await s.slot('10:45')
    s.at('11:00')
    await s.resume()
    await ibFill(s.f, s.runId, 'buy', 3, 50_000n, IB_PREV)
    await s.slot('12:00')
    expect(changed(s)).toHaveLength(2)
  })

  test('no take-profit line of the old list is taken back', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    await s.f.repos.ibDayNoticeRepo.put(s.runId, IB_TODAY, 'take-profit')
    await s.recorded()
    await s.slot('10:45')
    s.at('11:00')
    expect(await s.resume()).toEqual(SENT)
    expect(await s.f.repos.ibDayNoticeRepo.has(s.runId, IB_TODAY, 'take-profit')).toBe(false)
  })

  test('a second split the same day: voided and sent once more, voided 2', async () => {
    const s = await second()
    const list = await liveOrders(s)
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    // The pause message lists the second list, the one at the broker.
    const pause = s.sent.at(-1)!
    for (const o of list.filter((x) => x.price !== null)) expect(pause).toContain(`${o.shares} @ ${(Number(o.price) / 10_000).toFixed(2)}`)
    s.at('12:00')
    expect(await s.resume()).toEqual(SENT)
    expect((await s.voidedParts()).map((p) => p.voided)).toEqual([2, 2, 1, 1])
    expect(s.sent.at(-1)).toStartWith(`${NEW_LIST}, TQQQ, run ${s.runId}. They replace the list of 11:00.\n`)
  })

  test('his own pause voids it and no list follows, also when a split comes after it', async () => {
    const s = await second()
    s.at('11:10')
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'paused' })).status).toBe(200)
    expect((await s.mark())?.by).toEqual({ cause: 'pause' })
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    s.at('12:00')
    expect(await s.resume()).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'own-pause' } })
    await s.slot('13:00')
    await s.slot('15:00')
    expect(s.newLists()).toHaveLength(1)
  })

  test('his pause of a voided day leaves it void by the split: a later Resume still sends the new list', async () => {
    const s = await secondSetup()
    await s.voided()
    // Resumed with no price, so the day is still void when he pauses.
    s.f.ib.refs.length = 0
    s.price.value = null
    await s.resume()
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'paused' })).status).toBe(200)
    expect((await s.mark())?.by.cause).toBe('split')
    await s.slot('11:15')
    expect(s.newLists()).toEqual([])
    s.price.value = HALVED
    s.at('11:30')
    expect(await s.resume()).toEqual(SENT)
    expect(s.newLists()).toHaveLength(1)
  })

  test('the evening and the settle read the new list only', async () => {
    const s = await secondSetup()
    await s.voided()
    const old = await liveOrders(s)
    expect(await s.resume()).toEqual(SENT)
    const list = await liveOrders(s)
    expect((await partsOn(s)).plans.map((d) => d.orders)).toEqual([expect.arrayContaining(list)])
    await seedCloses(s.f, 'TQQQ', [[IB_TODAY, 50_000n]])
    const rows = (await assumedOn(s)).days[0]!.rows.map((r) => [r.order.price, r.order.shares])
    expect(rows.sort()).toEqual(list.map((o) => [o.price, o.shares]).sort())

    s.deps.today = () => NEXT
    s.at('09:00', NEXT)
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/assumed`, { through: IB_TODAY })).status).toBe(200)
    const booked = (await s.f.repos.ibFillRepo.listForRun(s.runId)).filter((f) => f.filledOn === IB_TODAY)
    const bought = (orders: typeof list) => orders.filter((o) => o.side === 'buy' && o.price !== null && o.price >= 50_000n).reduce((n, o) => n + o.shares, 0)
    expect(bought(list)).not.toBe(bought(old))
    expect(booked.map((f) => f.side)).toContain('buy')
    expect(booked.reduce((n, f) => n + f.shares, 0)).toBe(bought(list))
  })

  test('candles before 11:00 do not fill the new take-profit', async () => {
    const s = await second()
    const early = async () => (await assumedOn(s, IB_TODAY)).early.map((e) => e.date)
    const bar = (hhmm: string) => {
      const startAt = nyInstant(IB_TODAY, hhmm)
      const price = 60_000n
      s.f.bars.rows.push({
        startAt, endAt: startAt + 1800, tradeDate: IB_TODAY, session: 'regular', open: price, high: price, low: price, close: price, volume: 0n,
        ticker: 'TQQQ', barSize: '30m',
      })
    }
    bar('10:00')
    expect(await early()).toEqual([])
    bar('11:30')
    expect(await early()).toEqual([IB_TODAY])
  })

  test('a second list that reached no chat is sent again by the next pass, and the mark is gone', async () => {
    const s = await secondSetup()
    await s.voided()
    const send = s.deps.send
    s.deps.send = async () => { throw new Error('chat down') }
    expect(await s.resume()).toEqual(SENT)
    s.deps.send = send
    expect(await s.mark()).toBeNull()
    const n = s.sent.length
    await s.slot('11:30')
    expect(s.sent).toHaveLength(n + 1)
    expect(s.sent.at(-1)).toStartWith(`${NEW_LIST}, TQQQ, run ${s.runId}. They replace the list of 04:31.\nCancel first`)
    expect(s.sent.at(-1)).toContain(t('ib-orders-head', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, cycle: 1 }))
    expect(s.kinds().filter((k) => k === 'resend')).toHaveLength(1)
  })
})

describe('two resumes at once', () => {
  test('fix one list', async () => {
    const s = await secondSetup()
    await s.voided()
    const answers = await Promise.all([s.resume(), s.resume()])
    expect(answers.map((a) => a.kind).sort()).toEqual(['active', 'resumed'])
    expect(s.newLists()).toHaveLength(1)
    expect(await s.voidedParts()).toHaveLength(2)
    expect(s.kinds().filter((k) => k === 'morning')).toHaveLength(2)
  })
})
