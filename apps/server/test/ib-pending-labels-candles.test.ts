import { describe, expect, it } from 'bun:test'
import { loadDaysExpected } from '../src/domain/ib/pending-days'
import { labelRows, looseMarks } from '../src/domain/ib/pending-labels'
import { A_DAY, A_TICKER, DAY_ORDERS, assumedRun, order } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

const TP = 362_000n
const SECOND_TP = 350_000n

async function setup() {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, '2026-12-01')
  const run = (await f.repos.ibRunRepo.get(runId))!
  const days = () => loadDaysExpected(run, [A_DAY], f.repos)
  const booked = () => f.repos.ibFillRepo.listForRun(runId)
  return { f, runId, ...k, days, booked }
}
type Setup = Awaited<ReturnType<typeof setup>>
const row = (id: number, side: 'buy' | 'sell', shares: number, orderPrice: bigint | null) => ({ id, side, shares, orderPrice, filledOn: A_DAY })

/** Monday's orders sent at 04:30 and sent again, unchanged, at 11:10. */
async function resent(s: Setup) {
  await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
  await s.sentAt(A_DAY, '11:10', DAY_ORDERS)
  await s.backfilled(A_DAY)
}

/** Two sent rows of Monday: the morning's take-profit at 36.20 and a resend at 11:10 with 35.00. */
async function twoRows(s: Setup) {
  await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
  await s.sentAt(A_DAY, '11:10', [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'limit', 'take-profit', SECOND_TP, 75)])
  await s.backfilled(A_DAY)
}

describe('the labels of waiting rows use the take-profit as judged by the candles', () => {
  it('a screenshot take-profit of a day whose price was reached after hours is as expected, the order filled', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    s.candle(A_DAY, '17:30', 'post', 363_000n)
    const out = labelRows([row(1, 'sell', 75, TP)], await s.days(), [])
    expect(out.get(1)).toMatchObject({
      label: 'as-expected', row: { order: { kind: 'take-profit', price: TP }, outcome: 'filled', fillPrice: TP, place: 'after-close', seen: { by: 'candle', session: 'post' } },
    })
    // Without the candle the same row differs: the daily high did not reach the price.
    s.f.bars.rows.length = 0
    expect(labelRows([row(1, 'sell', 75, TP)], await s.days(), []).get(1)).toMatchObject({ label: 'differs', row: { outcome: 'uncertain' } })
  })

  it('after a resend with another take-profit, the older price reached before it is not expected; the newer one is judged from the resend', async () => {
    const s = await setup()
    await twoRows(s)
    await s.close(A_DAY, 310_200n, 363_000n)
    s.candle(A_DAY, '10:00', 'regular', 363_000n)
    expect(labelRows([row(1, 'sell', 75, TP)], await s.days(), []).get(1)).toMatchObject({ label: 'not-expected', row: null })
    expect(labelRows([row(1, 'sell', 75, SECOND_TP)], await s.days(), []).get(1))
      .toMatchObject({ label: 'differs', row: { order: { kind: 'take-profit', price: SECOND_TP }, outcome: 'uncertain' } })
  })

  it('a fill booked at the take-profit\'s price answers the judged order: its row is already booked and no row of the day carries a loose mark', async () => {
    const s = await setup()
    await resent(s)
    await s.close(A_DAY, 310_200n, 363_000n)
    s.candle(A_DAY, '10:00', 'regular', 363_000n)
    await s.f.repos.ibFillRepo.insert({
      runId: s.runId, side: 'sell', shares: 75, price: TP, fee: 0, filledOn: A_DAY, source: 'manual', orderKind: 'take-profit', orderPrice: TP,
    })
    const rows = [row(1, 'sell', 75, TP), row(2, 'sell', 25, 331_000n)]
    const days = await s.days()
    const booked = await s.booked()
    const out = labelRows(rows, days, booked)
    expect(out.get(1)).toMatchObject({ label: 'already-booked', row: { order: { kind: 'take-profit', price: TP } } })
    expect(looseMarks(rows, days, booked).size).toBe(0)
    // A fill at a price the day did not send answers no order of the day: it is loose and marks both rows.
    expect(looseMarks(rows, days, booked.map((f) => (f.source === 'manual' ? { ...f, orderPrice: SECOND_TP } : f))).size).toBe(2)
  })

  it('a day with no stored close and a candle that reached the price is not checked, and its row names the take-profit order', async () => {
    const s = await setup()
    await resent(s)
    s.candle(A_DAY, '10:00', 'regular', 363_000n)
    const days = await s.days()
    expect(days.get(A_DAY)).toMatchObject({ rows: null, checked: false, close: null, high: null })
    const out = labelRows([row(1, 'sell', 75, TP)], days, [])
    expect(out.get(1)).toEqual({
      label: 'not-checked', row: { order: order('sell', 'limit', 'take-profit', TP, 75), outcome: null, fillPrice: null, place: 'before-close' },
    })
  })

  it('a day whose newest row cannot be read has no orders, whatever the candles say', async () => {
    const s = await setup()
    await s.sentAt(A_DAY, '04:30', DAY_ORDERS)
    await s.sentAt(A_DAY, '11:10', 'not json')
    await s.backfilled(A_DAY)
    await s.close(A_DAY, 310_200n, 318_000n)
    s.candle(A_DAY, '10:00', 'regular', 363_000n)
    expect(labelRows([row(1, 'sell', 75, TP)], await s.days(), []).get(1)).toEqual({ label: 'no-orders', row: null })
  })
})
