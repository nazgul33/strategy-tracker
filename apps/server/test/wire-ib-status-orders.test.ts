import { describe, expect, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { DayBar } from '../src/domain/repo-types'
import { nyAt } from './ib-candles-fixture'
import { makeCapture } from './wire-capture-fakes'

type Harness = ReturnType<typeof makeCapture>
type Kind = 'morning' | 'resend' | 'provisional'

const TODAY = '2026-11-10'
const TOMORROW = '2026-11-11'
// 10:00 and 17:00 New York on 2026-11-10 (winter time).
const MORNING = () => new Date('2026-11-10T15:00:00Z')
const EVENING = () => new Date('2026-11-10T22:00:00Z')

// A run that holds 10 shares bought at $10.00 on 2026-11-03.
async function seedIb(h: Harness, name = 'I', ticker = 'TQQQ'): Promise<number> {
  const runId = await h.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-11-02' })
  await h.repos.ibFillRepo.insert({ runId, side: 'buy', shares: 10, price: 100_000n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })
  return runId
}

const logRow = (h: Harness, runId: number, kind: Kind, orders: object[], tradeDate: string, at?: number) =>
  h.repos.ibDayLogRepo.insert({
    runId, tradeDate, kind, stateJson: JSON.stringify({ cycleSeq: 1, kind: 'second-half' }), ordersJson: JSON.stringify(orders), explainJson: '[]', engineVersion: 1,
    ...(at === undefined ? {} : { at }),
  })

const buy = { side: 'buy', type: 'loc', kind: 'main', price: '111100', shares: 3, remarks: [] }
const sellMarket = { side: 'sell', type: 'moc', kind: 'quarter', price: null, shares: 2, remarks: [] }
const takeProfit = { side: 'sell', type: 'limit', kind: 'take-profit', price: '110000', shares: 5, remarks: [] }

const BUY_LINE = 'Buy 3 sh @ $11.11 (LOC, main row)'
const TP_LINE = 'Sell 5 sh @ $11.00 (limit, take-profit)'
const ASSUMED_LINE =
  "Today's take-profit (5 @ $11.00) is already assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Place the take-profit below only if that order did not fill."
const MISFIT_LINE =
  "Today's take-profit price ($11.00) was reached in the half hour from 10:00 New York (regular session), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill."
const BOOKED_LINE = "Today's take-profit already has booked take-profit fills for 5 shares, all the shares that order was for. Do not place the take-profit below."

function candle(h: Harness, hhmm: string, high: bigint): void {
  const startAt = nyAt(TODAY, hhmm)
  const bars: DayBar[] = [{ startAt, tradeDate: TODAY, session: 'regular', high, close: high }]
  ;(h.repos.priceBarRepo as { barsOn: () => Promise<DayBar[]> }).barsOn = async () => bars
}

describe('/orders lists the order day', () => {
  test('after 16:00 /orders lists tomorrow\'s evening resend row', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [sellMarket], TODAY)
    await logRow(h, id, 'resend', [buy], TOMORROW)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TOMORROW}:\n${BUY_LINE}`)
  })

  test('after 16:00 /orders lists tomorrow\'s evening provisional row', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [sellMarket], TODAY)
    await logRow(h, id, 'provisional', [buy], TOMORROW)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TOMORROW}:\n${BUY_LINE}`)
  })

  test('the newest message row of the day wins, a provisional one after a morning row too', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [sellMarket], TODAY)
    await logRow(h, id, 'provisional', [buy], TODAY)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}`)
  })

  test('before 16:00 it lists today\'s row', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy], TODAY)
    await logRow(h, id, 'resend', [sellMarket], TOMORROW)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}`)
  })

  test('after 16:00 with no row for tomorrow it lists today\'s', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy], TODAY)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}`)
  })

  test('an undelivered row is listed as any other', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    const row = await logRow(h, id, 'resend', [buy], TOMORROW)
    await h.repos.ibDayLogRepo.setDelivery(row, 'none')
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TOMORROW}:\n${BUY_LINE}`)
  })

  test('a provisional row alone is listed too, in Korean as well', async () => {
    const h = makeCapture({ runs: [], now: MORNING, lang: 'ko' })
    const id = await seedIb(h)
    await logRow(h, id, 'provisional', [buy], TODAY)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB 런 #200001 TQQQ\n${TODAY} 주문:\n매수 3주 @ $11.11 (LOC, 메인 행)`)
  })
})

describe('/orders says what today\'s take-profit is', () => {
  const at = nyAt(TODAY, '04:30')

  test('assumed adds ib-orders-early-assumed, last', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 111_000n)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}\n${ASSUMED_LINE}`)
  })

  test('booked adds ib-orders-early-booked', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 111_000n)
    await h.repos.ibFillRepo.insert({ runId: id, side: 'sell', shares: 5, price: 110_500n, fee: 0, filledOn: TODAY, source: 'manual', orderKind: 'take-profit', orderPrice: null })
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}\n${BOOKED_LINE}`)
  })

  test('Review Focus 1: two take-profit fills of today add up', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 111_000n)
    const sell = (shares: number) => ({ runId: id, side: 'sell' as const, shares, price: 110_500n, fee: 0, filledOn: TODAY, source: 'manual' as const, orderKind: 'take-profit' as const, orderPrice: null })
    await h.repos.ibFillRepo.insert(sell(3))
    await h.repos.ibFillRepo.insert(sell(2))
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}\n${BOOKED_LINE}`)
  })

  test('one take-profit fill of 2 shares leaves the other 3 to place', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    await h.repos.ibFillRepo.insert({ runId: id, side: 'sell', shares: 2, price: 110_500n, fee: 0, filledOn: TODAY, source: 'manual', orderKind: 'take-profit', orderPrice: null })
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text.split('\n').at(-1)).toBe("Today's take-profit already has booked take-profit fills for 2 shares. Place the take-profit below only for the 3 shares that order did not sell.")
  })

  test('after 16:00 with a take-profit fill booked today and no candle prints the booked line', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    await h.repos.ibFillRepo.insert({ runId: id, side: 'sell', shares: 5, price: 110_500n, fee: 0, filledOn: TODAY, source: 'manual', orderKind: 'take-profit', orderPrice: null })
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}\n${BOOKED_LINE}`)
  })

  test('a price reached while the run\'s fills do not hold with the sale adds the misfit line', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await h.repos.ibFillRepo.insert({ runId: id, side: 'sell', shares: 9, price: 120_000n, fee: 0, filledOn: '2026-11-09', source: 'manual', orderKind: null, orderPrice: null })
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 111_000n)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}\n${MISFIT_LINE}`)
  })

  test('the Korean line is the Korean message\'s', async () => {
    const h = makeCapture({ runs: [], now: MORNING, lang: 'ko' })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 111_000n)
    await h.handlers.onOrders('777')
    const last = h.sent[0]!.text.split('\n').at(-1)!
    expect(last).toContain('5주 @ $11.00')
    expect(last).toContain('10:00')
    expect(last).not.toContain('{')
  })

  test('none when the price was not reached, or when the row is of another day', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 109_000n)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}`)

    // After 16:00 the block is tomorrow's row: today's candles do not speak for it.
    const e = makeCapture({ runs: [], now: EVENING })
    const eid = await seedIb(e)
    await logRow(e, eid, 'morning', [buy, takeProfit], TODAY, at)
    await logRow(e, eid, 'resend', [buy, takeProfit], TOMORROW, nyAt(TODAY, '17:00'))
    candle(e, '10:00', 111_000n)
    await e.handlers.onOrders('777')
    expect(e.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TOMORROW}:\n${BUY_LINE}\n${TP_LINE}`)
  })

  test('after 16:00 with only today\'s row the early line shows while today\'s close is not stored', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 111_000n)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}\n${ASSUMED_LINE}`)
  })

  test('once today\'s close is stored (today is an assumed day) there is no early line', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy, takeProfit], TODAY, at)
    candle(h, '10:00', 111_000n)
    h.repos.priceHistoryRepo.listForTicker = async () => [{ tradeDate: TODAY, close: 108_000n, high: 112_000n }]
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\n${BUY_LINE}\n${TP_LINE}`)
  })
})
