import { describe, test, expect, spyOn } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs, createRun, postFill } from './http-fakes'
import { seedRead } from './read-seed'

const D = '2026-11-10' // makeDeps().today()
const WHY_PRICE = 'More than one order of this type could have filled; the one whose price is nearest the fill price was chosen.'

async function setup(chatIds?: string[]) {
  const f = makeFakes()
  const deps = makeDeps(f)
  if (chatIds) deps.allowedChatIds = chatIds
  const app = createApp(deps)
  const auth = await loginAs(app)
  const id = await createRun(app, auth, {
    name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000,
    seed: { cashCents: 50000, buckets: [{ shares: 10, buyPrice: '100.0000', filledOn: '2026-11-02' }] },
  })
  await f.repos.orderRepo.insertMany([
    { runId: id, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1030000n, shares: 10, status: 'open' },
    { runId: id, tradeDate: D, kind: 'stop_sell', bucketIdx: 0, limitPrice: 970000n, shares: 10, status: 'open' },
  ])
  return { f, deps, app, auth, id }
}

const postSell = (app: ReturnType<typeof createApp>, auth: Record<string, string>, id: number, shares: number, price: string) =>
  app.request(`/api/mr/runs/${id}/fills`, { method: 'POST', body: JSON.stringify({ side: 'sell', shares, price, filledOn: D }), headers: { ...json, ...auth } })

describe('sibling-cancel notification over HTTP', () => {
  test('a manual stop fill that empties the bucket tells every allowed chat to pull the other leg', async () => {
    const { f, app, auth, id } = await setup(['42', '43'])
    const res = await postSell(app, auth, id, 10, '96.50')
    expect(res.status).toBe(200)
    const text = `⚠️ Run #${id} AAPL: cancel bucket 1 target ($103.00) at your broker — the other leg already filled, so this order is no longer needed.`
    expect(f.sent).toEqual([{ chatId: '42', text }, { chatId: '43', text }])
    expect(f.notifications.map((n) => ({ runId: n.runId, chatId: n.chatId, text: n.text }))).toEqual([
      { runId: id, chatId: '42', text }, { runId: id, chatId: '43', text },
    ])
  })

  test('an edit that empties the bucket tells every allowed chat to pull the other leg', async () => {
    const { f, app, auth, id } = await setup(['42', '43'])
    expect((await postSell(app, auth, id, 6, '96.50')).status).toBe(200)
    const sellId = f.fills.find((x) => x.side === 'sell')!.id
    expect(f.sent).toEqual([])

    const res = await app.request(`/api/mr/runs/${id}/fills/${sellId}`, { method: 'PUT', body: JSON.stringify({ qty: 10, priceCents: 9650, feeCents: 0 }), headers: { ...json, ...auth } })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ ok: true, deltaCents: expect.any(Number) })
    expect(Object.keys(body).sort()).toEqual(['deltaCents', 'ok'])
    const text = `⚠️ Run #${id} AAPL: cancel bucket 1 target ($103.00) at your broker — the other leg already filled, so this order is no longer needed.`
    expect(f.sent).toEqual([{ chatId: '42', text }, { chatId: '43', text }])
  })

  test('the message follows the digest language setting', async () => {
    const { f, deps, app, auth, id } = await setup(['42'])
    f.settings.digestLang = 'ko'
    await deps.live.refresh()
    await postSell(app, auth, id, 10, '96.50')
    expect(f.sent).toHaveLength(1)
    expect(f.sent[0]!.text).toBe(`⚠️ 런 #${id} AAPL: 증권사에서 버킷 1 목표가 매도 ($103.00) 주문을 취소하세요 — 반대편 주문이 이미 체결되어 이 주문은 더 이상 필요하지 않습니다.`)
  })

  test('a partial manual fill sends nothing', async () => {
    const { f, app, auth, id } = await setup()
    expect((await postSell(app, auth, id, 4, '96.50')).status).toBe(200)
    expect(f.sent).toEqual([])
    expect(f.notifications).toEqual([])
  })

  test('with no allowed chats the booking succeeds, nothing is sent and the notice is recorded for the web', async () => {
    const { f, app, auth, id } = await setup([])
    expect((await postSell(app, auth, id, 10, '96.50')).status).toBe(200)
    expect(f.sent).toEqual([])
    const text = `⚠️ Run #${id} AAPL: cancel bucket 1 target ($103.00) at your broker — the other leg already filled, so this order is no longer needed.`
    expect(f.notifications.map((n) => ({ runId: n.runId, chatId: n.chatId, text: n.text }))).toEqual([{ runId: id, chatId: 'web', text }])
  })

  test('a Telegram outage never fails or rolls back the manual fill', async () => {
    const { f, deps, app, auth, id } = await setup()
    deps.send = async () => { throw new Error('telegram-down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await postSell(app, auth, id, 10, '96.50')
      expect(res.status).toBe(200)
      expect(f.fills.filter((x) => x.side === 'sell')).toHaveLength(1)
      expect(f.ledger.filter((l) => l.kind === 'sell')).toHaveLength(1)
      expect(f.orders.find((o) => o.kind === 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
      expect(f.states.get(id)!.buckets[0]!.state).toBe('empty')
      expect(errors).toHaveBeenCalled()
    } finally { errors.mockRestore() }
  })

  test('an ambiguous typed pending sell records and sends the attribution notice before the sibling notice', async () => {
    const f = makeFakes()
    const deps = makeDeps(f)
    deps.allowedChatIds = ['42']
    const app = createApp(deps)
    const auth = await loginAs(app)
    const id = await createRun(app, auth, {
      name: 'r2', ticker: 'AAPL', costPpm: 0, poolCents: 100000,
      seed: { cashCents: 50000, buckets: [{ shares: 10, buyPrice: '100.0000', filledOn: '2026-11-02' }, { shares: 10, buyPrice: '88.0000', filledOn: '2026-11-02' }] },
    })
    await f.repos.orderRepo.insertMany([
      { runId: id, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1030000n, shares: 10, status: 'open' },
      { runId: id, tradeDate: D, kind: 'stop_sell', bucketIdx: 0, limitPrice: 970000n, shares: 10, status: 'open' },
      { runId: id, tradeDate: D, kind: 'sell_loc', bucketIdx: 1, limitPrice: 1050000n, shares: 10, status: 'open' },
      { runId: id, tradeDate: D, kind: 'stop_sell', bucketIdx: 1, limitPrice: 990000n, shares: 10, status: 'open' },
    ])
    const pid = await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'sell', ticker: 'AAPL', shares: 10, price: 965000n, fee: null, filledOn: D, status: 'pending' })
    await seedRead(f.records.captureReadRepo, 'mr', pid, { side: 'sell', orderType: '매도/STOP(시장가)' })
    const res = await app.request(`/api/mr/pending/${pid}/confirm`, { method: 'POST', body: JSON.stringify({}), headers: { ...json, ...auth } })
    expect(res.status).toBe(200)
    const attributed = `ℹ️ Run #${id} AAPL: sell 10 sh @ $96.50 was booked to bucket 1 stop ($97.00, $0.50 away). Also possible: bucket 2 stop ($99.00, $2.50 away). ${WHY_PRICE}`
    const cancel = `⚠️ Run #${id} AAPL: cancel bucket 1 target ($103.00) at your broker — the other leg already filled, so this order is no longer needed.`
    expect(f.sent).toEqual([{ chatId: '42', text: attributed }, { chatId: '42', text: cancel }])
    expect(f.notifications.map((n) => ({ runId: n.runId, chatId: n.chatId, text: n.text }))).toEqual([
      { runId: id, chatId: '42', text: attributed }, { runId: id, chatId: '42', text: cancel },
    ])
  })

  test('confirming a pending sell over HTTP notifies as well', async () => {
    const { f, app, auth, id } = await setup()
    const pid = await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'sell', ticker: 'AAPL', shares: 10, price: 965000n, fee: null, filledOn: D, status: 'pending' })
    const res = await app.request(`/api/mr/pending/${pid}/confirm`, { method: 'POST', body: JSON.stringify({}), headers: { ...json, ...auth } })
    expect(res.status).toBe(200)
    expect(f.sent).toHaveLength(1)
    expect(f.sent[0]).toMatchObject({ chatId: '42' })
    expect(f.sent[0]!.text).toContain('bucket 1 target ($103.00)')
    expect(f.notifications).toHaveLength(1)
  })
})

describe('fill delete that removes a bucket\'s buy over HTTP', () => {
  test('answers with the unchanged body and tells every allowed chat to pull each open leg', async () => {
    const f = makeFakes()
    const deps = makeDeps(f)
    deps.allowedChatIds = ['42']
    const app = createApp(deps)
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 10, price: '100.00', filledOn: D })
    const buyId = f.fills.find((x) => x.side === 'buy')!.id
    await f.repos.orderRepo.insertMany([
      { runId: id, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1030000n, shares: 10, status: 'open' },
      { runId: id, tradeDate: D, kind: 'stop_sell', bucketIdx: 0, limitPrice: 970000n, shares: 10, status: 'open' },
    ])
    expect(f.sent).toEqual([])

    const res = await app.request(`/api/mr/runs/${id}/fills/${buyId}`, { method: 'DELETE', headers: auth })

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toEqual({ ok: true, deletedFillId: buyId, deltaCents: expect.any(Number) })
    expect(Object.keys(body).sort()).toEqual(['deletedFillId', 'deltaCents', 'ok'])
    const tail = 'at your broker — the buy it was placed for was deleted, so this order is no longer needed.'
    expect(f.sent).toEqual([
      { chatId: '42', text: `⚠️ Run #${id} AAPL: cancel bucket 1 target ($103.00) ${tail}` },
      { chatId: '42', text: `⚠️ Run #${id} AAPL: cancel bucket 1 stop ($97.00) ${tail}` },
    ])
  })
})
