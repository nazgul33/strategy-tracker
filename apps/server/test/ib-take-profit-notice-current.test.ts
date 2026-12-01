import { describe, expect, test } from 'bun:test'
import { notifyIbTakeProfit } from '../src/wire/ib-take-profit-notice'
import { A_START, A_TICKER } from './ib-assumed-fixture'
import { secondRun } from './ib-after-candles-fixture'
import { candlesKit } from './ib-candles-fixture'
import { ORDERS, REACHED, WED, setup } from './ib-take-profit-fixture'

// Two runs on the ticker, both with the day's orders sent and a candle that reached the price: each is due one line.
async function twoRuns() {
  const t = await setup()
  await t.withOrders()
  t.candle(WED, '08:30', 'pre', REACHED)
  const second = await secondRun(t.f)
  const k2 = candlesKit(t.f, second, A_TICKER)
  await k2.fill('buy', 100, 315_000n, A_START)
  await k2.sentAt(WED, '04:30', ORDERS)
  return { ...t, second }
}

describe('the take-profit step and a job run that was taken over', () => {
  test('a step that is no longer current stops before the next run', async () => {
    const t = await twoRuns()
    let checks = 0
    expect(await notifyIbTakeProfit(t.deps, () => checks++ < 1)).toBe(1)
    expect(t.sent).toHaveLength(1)
    expect(await t.f.repos.ibDayNoticeRepo.has(t.runId, WED, 'take-profit')).toBe(true)
    expect(await t.f.repos.ibDayNoticeRepo.has(t.second, WED, 'take-profit')).toBe(false)

    // current again (the run that took over): the run that was left is told, the first is not told twice
    expect(await notifyIbTakeProfit(t.deps)).toBe(1)
    expect(t.sent).toHaveLength(2)
  })

  test('without the callback every run is served', async () => {
    const t = await twoRuns()
    expect(await notifyIbTakeProfit(t.deps)).toBe(2)
    expect(t.sent).toHaveLength(2)
  })
})
