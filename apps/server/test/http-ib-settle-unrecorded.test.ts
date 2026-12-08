import { describe, expect, it, spyOn } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, A_START, A_TICKER, order } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'

/** Tuesday 2026-12-08, 10:00 New York. */
const TUE_AM = '2026-12-08T15:00:00Z'

describe('IB settles on the web: a chat got the orders but no notice row was recorded', () => {
  it('answers resent and delivered, like a recorded send that reached a chat', async () => {
    const s = await assumedHttp(TUE_AM, { allowedChatIds: ['42'] })
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await s.close(A_DAY, 345_000n, 350_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 340_000n, source: 'premarket' })
    await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: A_NEXT, kind: 'skipped', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    s.f.repos.notificationRepo.insert = async () => { throw new Error('notifications down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await acceptEnd((a) => s.settle(A_DAY, a))
      expect(res).toMatchObject({ status: 200, body: { resent: true, delivered: true } })
    } finally {
      errors.mockRestore()
    }
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.ib.logs.at(-1)).toMatchObject({ kind: 'resend', delivery: 'telegram' })
  })
})
