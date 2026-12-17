import { describe, expect, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { activeRun, makeCapture } from './wire-capture-fakes'

type Harness = ReturnType<typeof makeCapture>

// 10:00 New York on the harness's today (2026-11-10): the /orders tests do not depend on the hour they run at.
const MORNING = () => new Date('2026-11-10T15:00:00Z')

// A run that holds 10 shares bought at $10.00 on 2026-11-03; today is 2026-11-10.
async function seedIb(h: Harness, name = 'I', ticker = 'TQQQ'): Promise<number> {
  const runId = await h.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-11-02' })
  await h.repos.ibFillRepo.insert({ runId, side: 'buy', shares: 10, price: 100_000n, fee: 0, filledOn: '2026-11-03', source: 'manual', orderKind: null, orderPrice: null })
  return runId
}

const logRow = (h: Harness, runId: number, kind: 'morning' | 'resend' | 'provisional' | 'skipped', state: object, orders: object[], tradeDate = '2026-11-10') =>
  h.repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: JSON.stringify(state), ordersJson: JSON.stringify(orders), explainJson: '[]', engineVersion: 1 })

const buy = { side: 'buy', type: 'loc', kind: 'main', price: '111100', shares: 3, remarks: [] }
const sellMarket = { side: 'sell', type: 'moc', kind: 'quarter', price: null, shares: 2, remarks: [] }

const IB_NO_LOG = 'IB run #200001 TQQQ\nShares: 10  Cash: $1900.00\nNo orders were logged today.'
const IB_TODAY = 'IB run #200001 TQQQ\nShares: 10  Cash: $1900.00\nToday: second half  T: 5.000'

async function seedVr(h: Harness): Promise<void> {
  const runId = await h.repos.vrRunRepo.create({
    ...DEFAULT_VR_SETTINGS, ticker: 'TQQQ', name: 'Q', costPpm: 0, initialVCents: 935000, openingCashCents: 965000, openedOn: '2026-10-30',
  })
  await h.repos.vrFillRepo.insert({ runId, side: 'buy', shares: 177, price: 500_000n, fee: 0, filledOn: '2026-10-30', source: 'manual' })
}

function captureErrors() {
  const calls: unknown[][] = []
  const original = console.error
  console.error = (...args: unknown[]) => { calls.push(args) }
  return { calls, restore: () => { console.error = original } }
}

describe('IB blocks in /status', () => {
  test('after the MR and VR blocks, which are unchanged', async () => {
    const plain = makeCapture({ runs: [activeRun(1, 'NVDA')], now: MORNING })
    await seedVr(plain)
    await plain.handlers.onStatus('777')
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], now: MORNING })
    await seedVr(h)
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'second-half', reverseDay: 0, t: '5.000' }, [buy])
    await h.handlers.onStatus('777')
    expect(h.sent).toHaveLength(1)
    expect(h.sent[0]!.text).toBe(plain.sent[0]!.text + '\n\n' + IB_TODAY)
  })

  test('with only an IB run it is the IB block, not the no-runs text', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    await seedIb(h)
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe(IB_NO_LOG)
  })

  test('the newest morning or resend row of today decides the day; other kinds and other days do not', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'first-half', reverseDay: 0, t: '4.000' }, [])
    await logRow(h, id, 'resend', { kind: 'reverse', reverseDay: 3, t: '7.500' }, [])
    await logRow(h, id, 'provisional', { kind: 'first-buy', reverseDay: 0, t: '0.000' }, [])
    await logRow(h, id, 'morning', { kind: 'first-buy', reverseDay: 0, t: '0.000' }, [], '2026-11-09')
    // Yesterday is settled, so the day line is all this test reads.
    await h.repos.ibSettledDayRepo.mark(id, '2026-11-09', 'manual')
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nShares: 10  Cash: $1900.00\nToday: reverse day 3  T: 7.500')
  })

  test('the books are those of the current cycle', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await h.repos.ibFillRepo.insert({ runId: id, side: 'sell', shares: 10, price: 110_000n, fee: 0, filledOn: '2026-11-04', source: 'manual', orderKind: null, orderPrice: null })
    await h.repos.ibCycleRepo.open({
      runId: id, seq: 2, startDate: '2026-11-05', poolCents: 200_000, surplusCents: 1000, splits: 40, volatilityPpm: 150_000, costPpm: 0, openFillId: 2,
    })
    await h.repos.ibFillRepo.insert({ runId: id, side: 'buy', shares: 4, price: 100_000n, fee: 0, filledOn: '2026-11-06', source: 'manual', orderKind: null, orderPrice: null })
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nShares: 4  Cash: $1960.00\nNo orders were logged today.')
  })

  test('a recorded split that is not answered yet is assumed: the share count is doubled', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    await seedIb(h)
    await h.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-11-09', numerator: 2, denominator: 1 }, [])
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nShares: 20  Cash: $1900.00\nNo orders were logged today.')
  })

  test('/status counts the assumed fill', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    // 11-09: a buy of 3 at $11.11 or less was sent and the day closed at $11.00. Nothing is booked for that day.
    await logRow(h, id, 'morning', { cycleSeq: 1 }, [buy], '2026-11-09')
    h.repos.priceHistoryRepo.listForTicker = async () => [{ tradeDate: '2026-11-09', close: 110_000n, high: null }]
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nShares: 13  Cash: $1867.00\nNo orders were logged today.\n1 day waits to be settled on the run page.')
    // Settled as nothing filled, the day counts no fill.
    await h.repos.ibSettledDayRepo.mark(id, '2026-11-09', 'manual')
    await h.handlers.onStatus('777')
    expect(h.sent[1]!.text).toBe(IB_NO_LOG)
  })

  // 11-05: the sent orders cannot be read. 11-06: the buy was sent and the close stayed above it. 11-09: the close filled the buy.
  async function threeDays(h: Harness, id: number): Promise<void> {
    await h.repos.ibDayLogRepo.insert({ runId: id, tradeDate: '2026-11-05', kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '{not json', explainJson: '[]', engineVersion: 1 })
    await logRow(h, id, 'morning', { cycleSeq: 1 }, [buy], '2026-11-06')
    await logRow(h, id, 'morning', { cycleSeq: 1 }, [buy], '2026-11-09')
    h.repos.priceHistoryRepo.listForTicker = async () => [
      { tradeDate: '2026-11-05', close: 110_000n, high: null }, { tradeDate: '2026-11-06', close: 120_000n, high: null }, { tradeDate: '2026-11-09', close: 110_000n, high: null },
    ]
  }

  test('/status names the number of open assumed days', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    await threeDays(h, await seedIb(h))
    await h.handlers.onStatus('777')
    // The flagged day and the day with an assumed fill are open; the day with nothing assumed filled is not.
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nShares: 13  Cash: $1867.00\nNo orders were logged today.\n2 days wait to be settled on the run page.')
    const ko = makeCapture({ runs: [], now: MORNING, lang: 'ko' })
    await threeDays(ko, await seedIb(ko))
    await ko.handlers.onStatus('777')
    expect(ko.sent[0]!.text.split('\n').at(-1)).toBe('런 페이지에서 확정을 기다리는 날이 2일 있습니다.')
  })

  test('a run whose only assumed day has nothing assumed filled gets no such line', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { cycleSeq: 1 }, [buy], '2026-11-09')
    h.repos.priceHistoryRepo.listForTicker = async () => [{ tradeDate: '2026-11-09', close: 120_000n, high: null }]
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe(IB_NO_LOG)
  })

  test('active and paused runs are listed in ascending id; a paused one says so', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const a = await seedIb(h, 'A', 'TQQQ')
    const b = await seedIb(h, 'B', 'SOXL')
    await h.repos.ibRunRepo.updateStatus(a, 'paused', null)
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe(
      `IB run #${a} TQQQ\nPaused: no orders go out.\nShares: 10  Cash: $1900.00\nNo orders were logged today.\n\n`
      + `IB run #${b} SOXL\nShares: 10  Cash: $1900.00\nNo orders were logged today.`,
    )
  })

  test('a run whose block throws is logged and left out; the other strategies and runs are still sent', async () => {
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], now: MORNING })
    await seedVr(h)
    const bad = await seedIb(h, 'Bad', 'TQQQ')
    const good = await seedIb(h, 'Good', 'SOXL')
    const list = h.repos.ibFillRepo.listForRun
    h.repos.ibFillRepo.listForRun = (runId: number) => (runId === bad ? Promise.reject(new Error('db down')) : list(runId))
    const errors = captureErrors()
    try {
      await h.handlers.onStatus('777')
    } finally {
      errors.restore()
    }
    const plain = makeCapture({ runs: [activeRun(1, 'NVDA')], now: MORNING })
    await seedVr(plain)
    await plain.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe(plain.sent[0]!.text + `\n\nIB run #${good} SOXL\nShares: 10  Cash: $1900.00\nNo orders were logged today.`)
    expect(errors.calls).toEqual([
      ['ib read could not open the next cycle:', { runId: bad }, 'Error: db down'],
      ['ib status block failed:', { runId: bad }, 'Error: db down'],
    ])
  })

  test('Korean', async () => {
    const h = makeCapture({ runs: [], now: MORNING, lang: 'ko' })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'second-half', reverseDay: 0, t: '5.000' }, [buy])
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toBe('IB 런 #200001 TQQQ\n보유: 10주  현금: $1900.00\n오늘: 후반전  T: 5.000')
  })
})

describe('IB blocks in /orders', () => {
  test('the logged orders after the MR orders', async () => {
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'second-half', reverseDay: 0, t: '5.000' }, [buy, sellMarket])
    h.repos.orderRepo.listOpenForDate = async () => [{
      id: 1, runId: 1, bucketIdx: 0, kind: 'buy_loc', limitPrice: 1_700_000n, shares: 10, tradeDate: '2026-11-10',
      status: 'open', skipReason: null, cancelReason: null, reportedAt: null,
    }]
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(
      'Run #1 NVDA\n#1 buy_loc 10 sh @ $170.00\n\n'
      + 'IB run #200001 TQQQ\nOrders for 2026-11-10:\nBuy 3 sh @ $11.11 (LOC, main row)\nSell 2 sh at market on close (MOC, quarter sell)',
    )
  })

  test('with only an IB run it is the IB block', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'second-half' }, [buy])
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nOrders for 2026-11-10:\nBuy 3 sh @ $11.11 (LOC, main row)')
  })

  test('a resend row logged later replaces the morning row', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'second-half' }, [buy])
    await logRow(h, id, 'resend', { kind: 'second-half' }, [sellMarket])
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nOrders for 2026-11-10:\nSell 2 sh at market on close (MOC, quarter sell)')
  })

  test('a run without a row today, with a row of another kind or with no orders adds nothing', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const a = await seedIb(h, 'A', 'TQQQ')
    const b = await seedIb(h, 'B', 'SOXL')
    const c = await seedIb(h, 'C', 'AAPL')
    await seedIb(h, 'D', 'MSFT')
    await logRow(h, a, 'morning', { kind: 'second-half' }, [buy], '2026-11-09')
    await logRow(h, b, 'skipped', { kind: 'second-half' }, [buy])
    await logRow(h, c, 'morning', { kind: 'second-half' }, [])
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe('No orders due on 2026-11-10.')
  })

  test('a run whose log row is malformed is logged and left out; the other strategies and runs are still sent', async () => {
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], now: MORNING })
    await seedVr(h)
    const bad = await seedIb(h, 'Bad', 'TQQQ')
    const good = await seedIb(h, 'Good', 'SOXL')
    await logRow(h, good, 'morning', { kind: 'second-half' }, [buy])
    await h.repos.ibDayLogRepo.insert({ runId: bad, tradeDate: '2026-11-10', kind: 'morning', stateJson: '{}', ordersJson: '{not json', explainJson: '[]', engineVersion: 1 })
    h.repos.orderRepo.listOpenForDate = async () => [{
      id: 1, runId: 1, bucketIdx: 0, kind: 'buy_loc', limitPrice: 1_700_000n, shares: 10, tradeDate: '2026-11-10',
      status: 'open', skipReason: null, cancelReason: null, reportedAt: null,
    }]
    const errors = captureErrors()
    try {
      await h.handlers.onOrders('777')
    } finally {
      errors.restore()
    }
    expect(h.sent[0]!.text).toBe(
      'Run #1 NVDA\n#1 buy_loc 10 sh @ $170.00\n\n'
      + `IB run #${good} SOXL\nOrders for 2026-11-10:\nBuy 3 sh @ $11.11 (LOC, main row)`,
    )
    expect(errors.calls).toHaveLength(1)
    expect(errors.calls[0]!.slice(0, 2)).toEqual(['ib orders block failed:', { runId: bad }])
  })

  test('a paused run lists the orders it was sent today, and nothing without a row', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'second-half' }, [buy])
    await h.repos.ibRunRepo.updateStatus(id, 'paused', null)
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe('IB run #200001 TQQQ\nOrders for 2026-11-10:\nBuy 3 sh @ $11.11 (LOC, main row)')
    const bare = makeCapture({ runs: [], now: MORNING })
    const none = await seedIb(bare)
    await bare.repos.ibRunRepo.updateStatus(none, 'paused', null)
    await bare.handlers.onOrders('777')
    expect(bare.sent[0]!.text).toBe('No orders due on 2026-11-10.')
  })

  test('Korean', async () => {
    const h = makeCapture({ runs: [], lang: 'ko', now: MORNING })
    const id = await seedIb(h)
    await logRow(h, id, 'morning', { kind: 'second-half' }, [buy])
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe('IB 런 #200001 TQQQ\n2026-11-10 주문:\n매수 3주 @ $11.11 (LOC, 메인 행)')
  })
})
