import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { IB_TODAY, silence } from './ib-day-fixture'
import { HALVED } from './ib-split-pass-fixture'
import { NEW_LIST, secondSetup, type SecondSetup } from './ib-second-list-fixture'

const SENT = { kind: 'resumed', today: { kind: 'sent', same: false } } as const
const CANCEL = 'Cancel at your broker the orders sent today'
const WAITS = 'The new list for today (2026-12-08) waits for a price'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** Every send fails until the answer is called. */
function chatDown(s: SecondSetup): () => void {
  const send = s.deps.send
  s.deps.send = async () => { throw new Error('chat down') }
  return () => { s.deps.send = send }
}

/** The priced orders of the live parts, as a pause message and a head write them, and as a cancel message does. */
const priced = async (s: SecondSetup, write: (shares: number, price: string) => string) => (await s.full()).flatMap((p) => ordersOf(p.ordersJson)!)
  .filter((o) => o.price !== null).map((o) => write(o.shares, (Number(o.price) / 10_000).toFixed(2)))
const lines = (s: SecondSetup) => priced(s, (shares, price) => `${shares} @ ${price}`)
const cancelLines = (s: SecondSetup) => priced(s, (shares, price) => `${shares} sh @ $${price}`)
const head = (s: SecondSetup, time: string) => `${NEW_LIST}, TQQQ, run ${s.runId}. They replace the list of ${time}.\n`

function expectNames(text: string, named: string[], unseen: string[]) {
  for (const line of named) expect(text).toContain(line)
  for (const line of unseen) expect(text).not.toContain(line)
}

describe('a second list that is sent again', () => {
  test('chat down from the pause until after the Resume: the repeat says what it replaces and to cancel first', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    const first = await lines(s)
    const up = chatDown(s)
    await s.recorded()
    await s.slot('10:45')
    s.at('11:00')
    expect(await s.resume()).toEqual(SENT)
    up()
    const n = s.sent.length
    await s.slot('11:30')
    await s.slot('12:00')
    expect(s.sent).toHaveLength(n + 1)
    expect(s.sent.at(-1)).toStartWith(head(s, '04:31'))
    expectNames(s.sent.at(-1)!.split('\n')[1]!, ['Cancel first, if they are still at the broker:', ...first], [])
  })

  test('"Resend" carries the head too', async () => {
    const s = await secondSetup()
    await s.voided()
    expect(await s.resume()).toEqual(SENT)
    const n = s.sent.length
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`)).status).toBe(200)
    expect(s.sent).toHaveLength(n + 1)
    expect(s.sent.at(-1)).toStartWith(head(s, '04:31'))
  })
})

describe('a cancel list names every list he may still have at the broker', () => {
  /** The first list told, the second sent while the chat is down. */
  async function secondUnseen() {
    const s = await secondSetup()
    await s.voided()
    const first = await lines(s)
    const firstCancel = await cancelLines(s)
    const up = chatDown(s)
    expect(await s.resume()).toEqual(SENT)
    return { s, up, first, firstCancel, second: await lines(s), secondCancel: await cancelLines(s) }
  }

  test('a second list he may have placed from the run page: the pause message and the next head name it and the first', async () => {
    const { s, up, first, second } = await secondUnseen()
    up()
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    expectNames(s.sent.at(-1)!, [...second, ...first], [])
    s.at('12:00')
    expect(await s.resume()).toEqual(SENT)
    expect(s.sent.at(-1)).toStartWith(head(s, '11:00'))
    expectNames(s.sent.at(-1)!.split('\n')[1]!, [...second, ...first], [])
  })

  test('its pause message lost too, Resume with no price, chat back: the cancel message names both lists', async () => {
    const { s, up, firstCancel, secondCancel } = await secondUnseen()
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    s.at('12:00')
    s.f.ib.refs.length = 0
    s.price.value = null
    expect(await s.resume()).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'no-price' } })
    up()
    const n = s.sent.length
    await s.slot('12:30')
    expect(s.sent[n]).toContain(CANCEL)
    expectNames(s.sent[n]!, [...secondCancel, ...firstCancel], [])
  })

  test('every list told: the newest alone', async () => {
    const { s, up, first } = await secondUnseen()
    up()
    await s.slot('11:15')
    const second = await lines(s)
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    expectNames(s.sent.at(-1)!, second, first)
    s.at('12:00')
    await s.resume()
    expect(s.sent.at(-1)).toStartWith(head(s, '11:00'))
    expectNames(s.sent.at(-1)!.split('\n')[1]!, second, first)
  })

  test('when no list reached him, the newest alone', async () => {
    const s = await secondSetup()
    const first = await (async () => { const up = chatDown(s); await s.voided(); const named = await lines(s); await s.resume(); up(); return named })()
    const second = await lines(s)
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    expectNames(s.sent.at(-1)!, second, first)
  })

  test('an order that stands in both lists in the same terms is named once', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    await s.split()
    await s.slot('10:45')
    s.at('11:00')
    const orders = await cancelLines(s)
    const up = chatDown(s)
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })).status).toBe(201)
    up()
    expect(await cancelLines(s)).toEqual(orders)
    s.at('11:10')
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'paused' })).status).toBe(200)
    const text = s.sent.at(-1)!
    for (const line of orders) expect(text.split(line)).toHaveLength(2)
  })
})

describe('an undelivered cancel message on a day that may be fixed again', () => {
  /** The chat back and still no price: the cancel list, and the line that the new list waits. Then the price, and the list. */
  async function cancelThenList(s: SecondSetup, orders: string[]) {
    const n = s.sent.length
    await s.slot('11:30')
    const told = s.sent.slice(n)
    expect(told[0]).toContain(CANCEL)
    expectNames(told[0]!, orders, [])
    expect(told.slice(1).map((text) => text.includes(WAITS))).toEqual([true])
    s.price.value = HALVED
    await s.slot('12:00')
    expect(s.newLists()).toHaveLength(1)
    expect(s.sent.filter((text) => text.includes(CANCEL))).toHaveLength(1)
  }
  const noPrice = (s: SecondSetup) => { s.f.ib.refs.length = 0; s.price.value = null }

  test('chat down at the pause, Resume with no price, chat back: the cancel list goes out', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    const first = await cancelLines(s)
    const up = chatDown(s)
    await s.recorded()
    await s.slot('10:45')
    s.at('11:00')
    noPrice(s)
    expect(await s.resume()).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'no-price' } })
    up()
    await cancelThenList(s, first)
  })

  test('the same for a split he enters himself while the chat is down', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    const first = await cancelLines(s)
    const up = chatDown(s)
    s.at('11:00')
    noPrice(s)
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect(res.status).toBe(201)
    up()
    await cancelThenList(s, first)
  })
})
