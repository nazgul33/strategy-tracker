import { describe, expect, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { DayBar } from '../src/domain/repo-types'
import { nyAt } from './ib-candles-fixture'
import { makeCapture } from './wire-capture-fakes'

type Harness = ReturnType<typeof makeCapture>

const TODAY = '2026-11-10'
// 10:00 New York on 2026-11-10.
const MORNING = () => new Date('2026-11-10T15:00:00Z')

/** 10 shares bought at $10.00 on 11-03 and all sold at $12.00 on 11-09, booked into the store and read by nobody since: cycle 2 opens on 11-10, today. */
async function unreadSellOut(h: Harness): Promise<number> {
  const runId = await h.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 200_000), ticker: 'TQQQ', name: 'I', costPpm: 0, startDate: '2026-11-02' })
  const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
    h.repos.ibFillRepo.insert({ runId, side, shares: 10, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
  await fill('buy', 100_000n, '2026-11-03')
  await fill('sell', 120_000n, '2026-11-09')
  expect(await h.repos.ibCycleRepo.listForRun(runId)).toHaveLength(1)
  return runId
}

const logRow = (h: Harness, runId: number, orders: object[], at: number) =>
  h.repos.ibDayLogRepo.insert({
    runId, tradeDate: TODAY, kind: 'morning', stateJson: JSON.stringify({ cycleSeq: 2, kind: 'first-buy' }), ordersJson: JSON.stringify(orders), explainJson: '[]', engineVersion: 1, at,
  })

describe('IB blocks read the opened cycle', () => {
  test('/status after an unread sell-out shows cycle 2\'s books', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await unreadSellOut(h)
    await h.handlers.onStatus('777')
    expect(h.sent[0]!.text).toContain('Shares: 0  Cash: $2000.00')
    expect((await h.repos.ibCycleRepo.listForRun(id)).map((c) => c.seq)).toEqual([1, 2])
  })

  test('/orders\' early line reads the opened cycle', async () => {
    const h = makeCapture({ runs: [], now: MORNING })
    const id = await unreadSellOut(h)
    const takeProfit = { side: 'sell', type: 'limit', kind: 'take-profit', price: '110000', shares: 5, remarks: [] }
    await logRow(h, id, [takeProfit], nyAt(TODAY, '04:30'))
    const bars: DayBar[] = [{ startAt: nyAt(TODAY, '10:00'), tradeDate: TODAY, session: 'regular', high: 111_000n, close: 111_000n }]
    ;(h.repos.priceBarRepo as { barsOn: () => Promise<DayBar[]> }).barsOn = async () => bars
    await h.handlers.onOrders('777')
    // Cycle 2 holds nothing on its first morning, so the sale does not hold with the books: the misfit line, as cycle 1's sold-out books give it.
    expect(h.sent[0]!.text).toContain(`Orders for ${TODAY}:\nSell 5 sh @ $11.00 (limit, take-profit)\nToday's take-profit price ($11.00) was reached`)
    expect(h.sent[0]!.text).toContain('the run\'s fills do not hold with that sale')
    expect((await h.repos.ibCycleRepo.listForRun(id)).map((c) => c.seq)).toEqual([1, 2])
  })
})
