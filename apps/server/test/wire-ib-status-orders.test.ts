import { describe, expect, spyOn, test } from 'bun:test'
import type { DayBar } from '../src/domain/repo-types'
import { nyAt } from './ib-candles-fixture'
import { makeCapture } from './wire-capture-fakes'
import { MORNING, TODAY, buy, seedIb, sellMarket, type Harness } from './wire-ib-status-fixture'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { t } from '@st/telegram/i18n'
import { setIbStatus } from '../src/domain/ib/runs'
import { pauseForSplitLocked } from '../src/domain/run-pause'
import { ibOrdersBlocks } from '../src/wire/ib-status'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { resumeIb } from './ib-held-fixture'
import { fixedDay, holdingDay, insertLimitOnly, insertLogRow } from './ib-plan-fixture'

type Kind = 'morning' | 'resend' | 'provisional'

const TOMORROW = '2026-11-11'
// 17:00 New York on 2026-11-10 (winter time).
const EVENING = () => new Date('2026-11-10T22:00:00Z')

const logRow = (h: Harness, runId: number, kind: Kind, orders: object[], tradeDate: string, at?: number) =>
  insertLogRow(h.repos, {
    runId, tradeDate, kind, stateJson: JSON.stringify({ cycleSeq: 1, kind: 'second-half' }), ordersJson: JSON.stringify(orders), explainJson: '[]', engineVersion: 1,
    ...(at === undefined ? {} : { at }),
  })

const takeProfit = { side: 'sell', type: 'limit', kind: 'take-profit', price: '110000', shares: 5, remarks: [] }

const BUY_LINE = 'Buy 3 sh @ $11.11 (LOC, main row)'
const TP_LINE = 'Sell 5 sh @ $11.00 (limit, take-profit)'
const ASSUMED_LINE =
  "Today's take-profit (5 @ $11.00) is already assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Place the take-profit below only if that order did not fill."
const MISFIT_LINE =
  "Today's take-profit price ($11.00) was reached in the half hour from 10:00 New York (regular session), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill."
const BOOKED_LINE = "Today's take-profit already has booked take-profit fills for 5 sh, all the shares that order was for. Do not place the take-profit below."

function candle(h: Harness, hhmm: string, high: bigint): void {
  const startAt = nyAt(TODAY, hhmm)
  const bars: DayBar[] = [{ startAt, tradeDate: TODAY, session: 'regular', high, close: high }]
  ;(h.repos.priceBarRepo as { barsOn: () => Promise<DayBar[]> }).barsOn = async () => bars
}

describe('/orders lists the order day', () => {
  test('after 16:00 /orders lists tomorrow\'s stored parts', async () => {
    const h = makeCapture({ runs: [], now: EVENING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [sellMarket], TODAY)
    await logRow(h, id, 'resend', [buy], TOMORROW)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TOMORROW}:\n${BUY_LINE}`)
  })

  test('the stored parts are listed: a later log row of the day is not', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [sellMarket], TODAY)
    await logRow(h, id, 'provisional', [buy], TODAY)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(`IB run #200001 TQQQ\nOrders for ${TODAY}:\nSell 2 sh at market on close (MOC, quarter sell)`)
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

  test('the list is in Korean too', async () => {
    const h = makeCapture({ runs: [], now: MORNING, lang: 'ko' })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', [buy], TODAY)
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
    expect(h.sent[0]!.text.split('\n').at(-1)).toBe("Today's take-profit already has booked take-profit fills for 2 sh. Place the take-profit below only for the 3 sh that order did not sell.")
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

const NEXT = '2026-12-09'
const linesOf = (block: string) => block.split('\n').slice(2)

describe('/orders reads the stored day plan', () => {
  test('the union of the parts of the order day, else of today', async () => {
    const whole = await fixedDay()
    expect(linesOf((await ibOrdersBlocks(whole.f.repos, 'en', IB_TODAY, IB_TODAY))[0]!)).toHaveLength(8)

    const limitOnly = await holdingDay()
    const takeProfit = { side: 'sell' as const, type: 'limit' as const, kind: 'take-profit' as const, price: 115_000n, shares: 8, remarks: [] }
    await insertLimitOnly(limitOnly.f.repos, { runId: limitOnly.runId, tradeDate: IB_TODAY, limit: [takeProfit] })
    expect(linesOf((await ibOrdersBlocks(limitOnly.f.repos, 'en', IB_TODAY, IB_TODAY))[0]!)).toHaveLength(1)

    const closed = await fixedDay()
    closed.at('16:05')
    expect(linesOf((await ibOrdersBlocks(closed.f.repos, 'en', IB_TODAY, NEXT))[0]!)).toHaveLength(8)
  })

  test('the stored orders are listed although the books moved', async () => {
    const { f, runId } = await fixedDay()
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    const [block] = await ibOrdersBlocks(f.repos, 'en', IB_TODAY, IB_TODAY)
    expect(block).toContain('Sell 8 sh @ $11.50')
  })

  for (const orderDate of [IB_TODAY, NEXT]) {
    test(`a day cancelled by a split shows the line and no order (order day ${orderDate})`, async () => {
      const { f, runId } = await fixedDay()
      await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
      expect(await ibOrdersBlocks(f.repos, 'en', IB_TODAY, orderDate)).toEqual([
        `IB run #${runId} TQQQ\n${t('ib-orders-cancelled-split', 'en', { date: IB_TODAY })}`,
      ])
    })

    test(`a day cancelled by the owner's pause shows the line, paused and resumed (order day ${orderDate})`, async () => {
      const { f, run, runId, plans } = await fixedDay()
      const line = () => [`IB run #${runId} TQQQ\n${t('ib-orders-cancelled-pause', 'en', { date: IB_TODAY })}`]
      await setIbStatus(run, 'paused', plans)
      expect(await ibOrdersBlocks(f.repos, 'en', IB_TODAY, orderDate)).toEqual(line())
      await resumeIb(f.repos, run.id, plans.now)
      expect(await ibOrdersBlocks(f.repos, 'en', IB_TODAY, orderDate)).toEqual(line())
    })
  }

  test('a suspected split\'s hold voids the orders in words that fit a price move', async () => {
    const { f, runId } = await fixedDay()
    const run = { ...(await f.repos.ibRunRepo.get(runId))!, strategy: 'ib' as const }
    const seen = { before: 100_000n, beforeOn: IB_PREV, after: 50_000n, afterOn: IB_TODAY, afterAt: null, ratioNum: 2, ratioDen: 1 }
    const written = await pauseForSplitLocked(f.repos, run, {
      effectiveOn: IB_TODAY, found: 'jump', numerator: null, denominator: null, recorded: false, source: 'prices', seen,
    }, { today: IB_TODAY, time: '04:30', at: 0 })
    written.cancelled!.turn?.done()
    expect(await ibOrdersBlocks(f.repos, 'en', IB_TODAY, IB_TODAY)).toEqual([
      `IB run #${runId} TQQQ\nThe orders of ${IB_TODAY} are void after a stock split or a price move like one: cancel them at your broker.`,
    ])
  })

  test('a day fixed with no orders and then cancelled adds nothing', async () => {
    const { f, runId } = await holdingDay()
    await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [] })
    await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'pause' })
    expect(await ibOrdersBlocks(f.repos, 'en', IB_TODAY, IB_TODAY)).toEqual([])
  })

  test('a run whose stored part cannot be read is logged and left out; the other run is listed', async () => {
    const { f, runId } = await fixedDay()
    const other = await f.repos.ibRunRepo.create({ ...defaultIbSettings('SOXL', 200_000), ticker: 'SOXL', name: 'S', costPpm: 0, startDate: IB_TODAY })
    await insertLimitOnly(f.repos, { runId: other, tradeDate: IB_TODAY, limit: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 115_000n, shares: 8, remarks: [] }] })
    f.ib.plans.find((p) => p.runId === runId && p.part === 'close')!.ordersJson = '{'
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await ibOrdersBlocks(f.repos, 'en', IB_TODAY, IB_TODAY)).toEqual([`IB run #${other} SOXL\nOrders for ${IB_TODAY}:\nSell 8 sh @ $11.50 (limit, take-profit)`])
      expect(errors.mock.calls.map((c) => c.slice(0, 2))).toEqual([['ib orders block failed:', { runId }]])
    } finally {
      errors.mockRestore()
    }
  })
})
