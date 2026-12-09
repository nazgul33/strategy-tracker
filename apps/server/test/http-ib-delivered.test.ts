import { describe, expect, spyOn, test } from 'bun:test'
import { logRow } from '../src/domain/ib/day-log'
import { loadIbDetail } from '../src/domain/ib/runs'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { WED_AM, assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { nyNow } from './ny-now-fixture'

const CHATS = ['42', '43']

/** A `send` that reaches the chats until `down.on` is set; every message that got through is kept. */
function flakySend() {
  const down = { on: false }
  const got: string[] = []
  const send = async (chatId: string, text: string) => {
    if (down.on) throw new Error('telegram is down')
    got.push(`${chatId}:${text.slice(0, 20)}`)
  }
  return { down, got, send }
}

/** 100 shares booked; Monday and Tuesday are assumed; Wednesday's plan is final and has a stored reference price. */
async function threeDays(over: Parameters<typeof assumedHttp>[1]) {
  const s = await assumedHttp(WED_AM, over)
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  return s
}

const sentOrders = async (s: AssumedHttp) => (await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body
const quiet = () => spyOn(console, 'error').mockImplementation(() => {})
const lastDelivery = (s: AssumedHttp) => s.f.ib.logs.at(-1)!.delivery

describe('a settle whose changed orders reach no chat', () => {
  test('a settle whose changed orders reach no chat answers resent true, delivered false; the resend row reads none', async () => {
    const t = flakySend()
    const s = await threeDays({ allowedChatIds: CHATS, send: t.send })
    expect((await sentOrders(s)).delivered).toBe(true)
    expect(lastDelivery(s)).toBe('telegram')
    t.down.on = true
    const errors = quiet()
    try {
      const res = await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ resent: true, delivered: false })
    } finally {
      errors.mockRestore()
    }
    expect(s.f.ib.logs.filter((l) => l.kind === 'resend').map((l) => l.delivery)).toEqual(['telegram', 'none'])
  })

  test('the same settle with a working chat answers resent true, delivered true; a settle that changed nothing answers both false', async () => {
    const t = flakySend()
    const s = await threeDays({ allowedChatIds: CHATS, send: t.send })
    await sentOrders(s)
    const res = await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])
    expect(res.body).toMatchObject({ resent: true, delivered: true })
    expect(lastDelivery(s)).toBe('telegram')
    const undone = await s.req('DELETE', `/api/ib/runs/${s.runId}/settles/${s.f.ib.settles.at(-1)!.id}`)
    expect(undone.body).toMatchObject({ resent: true, delivered: true })
    const again = await s.req('POST', `/api/ib/runs/${s.runId}/assumed`, { through: A_NEXT })
    expect(again.body).toMatchObject({ resent: false, delivered: false })
  })
})

describe('POST /api/ib/runs/:id/resend answers delivered', () => {
  test('every chat failing: sent true, delivered false, the row reads none', async () => {
    const t = flakySend()
    t.down.on = true
    const s = await threeDays({ allowedChatIds: CHATS, send: t.send })
    const errors = quiet()
    try {
      const res = await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})
      expect(res).toEqual({ status: 200, body: { logId: s.f.ib.logs.at(-1)!.id, sent: true, delivered: false } })
    } finally {
      errors.mockRestore()
    }
    expect(lastDelivery(s)).toBe('none')
  })

  test('no allowed chat (the web only): sent true, delivered false, the row reads web', async () => {
    const s = await threeDays({ allowedChatIds: [] })
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})
    expect(res).toEqual({ status: 200, body: { logId: s.f.ib.logs.at(-1)!.id, sent: true, delivered: false } })
    expect(lastDelivery(s)).toBe('web')
  })

  test('a chat that got it: sent true, delivered true; no notice row recorded but the chat got it: sent false, delivered true', async () => {
    const s = await threeDays({ allowedChatIds: CHATS })
    expect((await sentOrders(s))).toMatchObject({ sent: true, delivered: true })
    const s2 = await threeDays({ allowedChatIds: CHATS })
    s2.f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const errors = quiet()
    try {
      expect(await sentOrders(s2)).toMatchObject({ sent: false, delivered: true })
    } finally {
      errors.mockRestore()
    }
  })
})

describe('a settings save "now" and a reference press', () => {
  const DAY = '2026-12-08'
  const AM = '2026-12-08T10:00:00Z' // 05:00 New York
  const SIX = '2026-12-08T11:00:00Z'

  test('a settings save "now" answers delivered true when the chat got the orders, false beside resent false', async () => {
    const s = await ibSetup(AM)
    const id = await newIbRun(s, { costPpm: 0, splits: 20 })
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 175, 100_000n, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 100_000n, source: 'premarket' })
    const run = (await s.f.repos.ibRunRepo.get(id))!
    const { plan, cycle } = await loadIbDetail(run, { repos: s.f.repos, now: nyNow(DAY, '04:30') })
    await s.f.repos.ibDayLogRepo.insert(logRow('morning', id, cycle.seq, plan))
    const { run: shown } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    const body = { ...shown.settings, costPpm: shown.costPpm, reverseAboveTenths: 174, reverseFrom: 'now' }
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, body)).toEqual({ status: 200, body: { resent: true, delivered: true } })
    const again = await s.req('POST', `/api/ib/runs/${id}/settings`, { ...body, reverseAboveTenths: 174 })
    expect(again.body).toEqual({ resent: false, delivered: false })
  })

  test('a reference press answers delivered true when the chat got the orders, and too-early answers delivered false', async () => {
    const s = await ibSetup(SIX, { askSplits: async () => false, fetchPreMarketPrice: async () => 105_000n, morningIdle: async () => {} })
    const id = await newIbRun(s, { costPpm: 0 })
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    await s.f.repos.ibDayLogRepo.insert({
      runId: id, tradeDate: DAY, kind: 'morning', engineVersion: 3, explainJson: '[]', stateJson: JSON.stringify({ cycleSeq: 1 }), ordersJson: JSON.stringify(plan.orders),
    })
    expect(await s.req('POST', `/api/ib/runs/${id}/reference`)).toEqual({ status: 200, body: { outcome: 'stored', resent: true, delivered: true } })
    s.setNow('2026-12-08T09:10:00Z') // 04:10 New York
    expect(await s.req('POST', `/api/ib/runs/${id}/reference`)).toEqual({ status: 200, body: { outcome: 'too-early', resent: false, delivered: false } })
  })
})

describe('confirm and confirm-all answer delivered beside resent', () => {
  test('confirm: delivered true when the chat got the replacing orders; resent true, delivered false when no chat did; both false when nothing changed', async () => {
    const t = flakySend()
    const s = await threeDays({ allowedChatIds: CHATS, send: t.send })
    await sentOrders(s)
    const at = (pid: number) => `/api/ib/runs/${s.runId}/pending/${pid}/confirm`
    const first = await s.pending({ shares: 5, price: 310_200n, orderPrice: 314_000n })
    const res = await s.req('POST', at(first), { seen: await s.seenOf(first) })
    expect(res.body).toMatchObject({ resent: true, delivered: true })

    const s2 = await threeDays({ allowedChatIds: CHATS, send: t.send })
    await sentOrders(s2)
    t.down.on = true
    const errors = quiet()
    try {
      const pid = await s2.pending({ shares: 5, price: 310_200n, orderPrice: 314_000n })
      const down = await s2.req('POST', `/api/ib/runs/${s2.runId}/pending/${pid}/confirm`, { seen: await s2.seenOf(pid) })
      expect(down.body).toMatchObject({ resent: true, delivered: false })
    } finally {
      errors.mockRestore()
    }
    t.down.on = false

    const s3 = await threeDays({ allowedChatIds: CHATS })
    await sentOrders(s3)
    const same = await s3.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, fee: 26 })
    const none = await s3.req('POST', `/api/ib/runs/${s3.runId}/pending/${same}/confirm`, { seen: await s3.seenOf(same) })
    expect(none.body).toMatchObject({ resent: false, delivered: false })
  })

  test('confirm-all: delivered true beside resent true; nothing booked answers both false', async () => {
    const s = await threeDays({ allowedChatIds: CHATS })
    await sentOrders(s)
    const all = `/api/ib/runs/${s.runId}/pending/confirm-all`
    expect((await s.req('POST', all)).body).toMatchObject({ confirmed: 0, resent: false, delivered: false })
    await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    expect((await s.req('POST', all)).body).toMatchObject({ confirmed: 1, resent: true, delivered: true })
  })

  test('confirm-all with every chat failing: resent true, delivered false', async () => {
    const t = flakySend()
    const s = await threeDays({ allowedChatIds: CHATS, send: t.send })
    await sentOrders(s)
    t.down.on = true
    await s.pending({ shares: 12, price: 299_000n, orderPrice: 314_000n })
    const errors = quiet()
    try {
      expect((await s.req('POST', `/api/ib/runs/${s.runId}/pending/confirm-all`)).body).toMatchObject({ confirmed: 1, resent: true, delivered: false })
    } finally {
      errors.mockRestore()
    }
  })
})
