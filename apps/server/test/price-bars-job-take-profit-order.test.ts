import { describe, expect, test } from 'bun:test'
import { A_START, A_TICKER, assumedRun } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { ORDERS } from './ib-take-profit-fixture'
import { PRICES, setup } from './split-decisions-notice-fixture'
import { WED } from './price-bars-job-fixture'

describe('the take-profit line comes after the collector\'s own messages', () => {
  test('a run with a daily candle message, a decision message and a take-profit line due records them in that order', async () => {
    // never read: the daily message gets a second line, so that it differs from the decision message
    const t = await setup({ owner: ['CCC'], readAt: null })
    await t.hold('CCC', null, null)
    const runId = await assumedRun(t.f)
    const k = candlesKit(t.f, runId, A_TICKER)
    await k.fill('buy', 100, 315_000n, A_START)
    await k.sentAt(WED, '04:30', ORDERS)
    k.candle(WED, '10:00', 'regular', 523_000n)
    t.at('15:33', WED) // 10:33 New York

    expect(typeof (await t.run())).toBe('object')
    const texts = t.f.notifications.map((n) => n.text)
    expect(texts).toHaveLength(3)
    expect(texts[0]).toContain('Price candles for CCC are not being stored')
    expect(texts[0]).toContain('The split calendar has not been read yet.')
    expect(texts[1]).toBe(PRICES('CCC'))
    expect(texts[2]).toContain('shares are assumed sold at $52.10')
    expect(t.f.notifications.map((n) => n.runId)).toEqual([null, null, runId])
  })
})
