import { describe, test, expect, spyOn } from 'bun:test'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { WED_AM, assumedHttp } from './ib-assumed-http-fixture'

const CHATS = ['42', '43']

describe('POST /api/ib/runs/:id/pending/confirm-all after an error that is not a refusal', () => {
  test('a repository that throws on the second day: the first day stays booked, the orders are sent once, the answer is 500', async () => {
    const s = await assumedHttp(WED_AM, { allowedChatIds: CHATS })
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 300_000n)
    await s.sent(A_NEXT, DAY_ORDERS)
    await s.close(A_NEXT, 300_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
    const url = `/api/ib/runs/${s.runId}/pending/confirm-all`
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    // Both days are booked at $29.90 instead of the assumed close of $30.00: Wednesday's plan is not the one sent.
    const first = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const second = await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    const confirmMany = s.f.repos.ibPendingRepo.confirmMany
    let calls = 0
    s.f.repos.ibPendingRepo.confirmMany = async (...a) => {
      if (++calls === 2) throw new Error('the database went away')
      return confirmMany(...a)
    }
    const sentBefore = s.f.sent.length
    const resendsBefore = s.f.ib.logs.filter((l) => l.kind === 'resend').length
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await s.app.request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...s.auth }, body: '{}' })).status).toBe(500)
    } finally {
      errors.mockRestore()
    }
    expect(calls).toBe(2)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, first))!.status).toBe('confirmed')
    expect((await s.f.repos.ibPendingRepo.get(s.runId, second))!.status).toBe('pending')
    expect(s.f.ib.fills.filter((f) => f.source === 'capture').map((f) => f.filledOn)).toEqual([A_DAY])
    expect(s.f.ib.logs.filter((l) => l.kind === 'resend')).toHaveLength(resendsBefore + 1)
    expect(s.f.sent.length).toBe(sentBefore + CHATS.length)
    for (const m of s.f.sent.slice(sentBefore)) expect(m.text.split('\n')[1]).toBe('These replace the orders sent earlier today.')
  })

  test('an error before any day is booked sends nothing', async () => {
    const s = await assumedHttp(WED_AM, { allowedChatIds: CHATS })
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 300_000n)
    await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    s.f.repos.ibPendingRepo.confirmMany = async () => { throw new Error('the database went away') }
    const sentBefore = s.f.sent.length
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect((await s.app.request(`/api/ib/runs/${s.runId}/pending/confirm-all`, { method: 'POST', headers: { 'content-type': 'application/json', ...s.auth }, body: '{}' })).status).toBe(500)
    } finally {
      errors.mockRestore()
    }
    expect(s.f.sent).toHaveLength(sentBefore)
  })
})
