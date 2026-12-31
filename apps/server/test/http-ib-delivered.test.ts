import { describe, expect, spyOn, test } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { logRow } from '../src/domain/ib/day-log'
import { loadIbDetail } from '../src/domain/ib/runs'
import { A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, order } from './ib-assumed-fixture'
import { WED_AM, assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { nyNow } from './ny-now-fixture'
import { fixSent, insertLogRow } from './ib-plan-fixture'

const CHATS = ['42', '43']
/** Tuesday 2026-12-08, 10:00 New York. */
const TUE_AM = '2026-12-08T15:00:00Z'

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

/** 100 shares booked; Monday and Tuesday are assumed; Wednesday's orders are fixed on its stored reference price. */
async function threeDays(over: Parameters<typeof assumedHttp>[1]) {
  const s = await assumedHttp(WED_AM, over)
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  await fixSent(s.f.repos, s.runId, '2026-12-09')
  return s
}

const sentOrders = async (s: AssumedHttp) => (await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body
const quiet = () => spyOn(console, 'error').mockImplementation(() => {})
const lastDelivery = (s: AssumedHttp) => s.f.ib.logs.at(-1)!.delivery

/** The plain notices that reached a chat, one per chat. */
const notices = (got: readonly string[]) => got.filter((m) => m.endsWith(':Tq  TQQQ — The order')).length
const rowsOf = (s: AssumedHttp, kind: string) => s.f.ib.logs.filter((l) => l.kind === kind)

describe('a settle after which the orders sent no longer match', () => {
  test('the notice reaches no chat: orders is differ, nothing is sent again, and a later write tells it', async () => {
    const t = flakySend()
    const s = await threeDays({ allowedChatIds: CHATS, send: t.send })
    expect((await sentOrders(s)).delivered).toBe(true)
    expect(lastDelivery(s)).toBe('telegram')
    t.down.on = true
    const errors = quiet()
    try {
      const res = await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ orders: 'differ' })
    } finally {
      errors.mockRestore()
    }
    expect(rowsOf(s, 'resend').map((l) => l.delivery)).toEqual(['telegram'])
    expect(rowsOf(s, 'changed')).toEqual([])
    t.down.on = false
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/assumed`, { through: A_NEXT })).body).toMatchObject({ orders: 'differ' })
    expect(notices(t.got)).toBe(CHATS.length)
    expect(rowsOf(s, 'changed')).toHaveLength(1)
  })

  test('with a working chat: differ, then null once the Undo brings the books back, and null for a settle that changes nothing', async () => {
    const t = flakySend()
    const s = await threeDays({ allowedChatIds: CHATS, send: t.send })
    await sentOrders(s)
    const res = await s.settleByHand(A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }])
    expect(res.body).toMatchObject({ orders: 'differ' })
    expect(notices(t.got)).toBe(CHATS.length)
    const undone = await s.req('DELETE', `/api/ib/runs/${s.runId}/settles/${s.f.ib.settles.at(-1)!.id}`)
    expect(undone.body).toMatchObject({ orders: null })
    const again = await s.req('POST', `/api/ib/runs/${s.runId}/assumed`, { through: A_NEXT })
    expect(again.body).toMatchObject({ orders: null })
    expect(notices(t.got)).toBe(CHATS.length)
  })
})

describe('IB settles on the web: a chat got the first orders but no notice row was recorded', () => {
  test('answers orders: sent, and the row reads telegram', async () => {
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
      expect(res).toMatchObject({ status: 200, body: { orders: 'sent' } })
    } finally {
      errors.mockRestore()
    }
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.ib.logs.at(-1)).toMatchObject({ kind: 'morning', delivery: 'telegram' })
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
})

describe('a settings save "now"', () => {
  const DAY = '2026-12-08'
  const AM = '2026-12-08T10:00:00Z' // 05:00 New York

  test('a settings save "now" that changes the sent orders answers differ, told once', async () => {
    const s = await ibSetup(AM)
    const id = await newIbRun(s, { costPpm: 0, splits: 20 })
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 175, 100_000n, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: DAY, price: 100_000n, source: 'premarket' })
    const run = (await s.f.repos.ibRunRepo.get(id))!
    const { plan, cycle } = await loadIbDetail(run, { repos: s.f.repos, now: nyNow(DAY, '04:30') })
    await insertLogRow(s.f.repos, logRow('morning', id, cycle.seq, plan))
    const { run: shown } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    const body = { ...shown.settings, costPpm: shown.costPpm, reverseAboveTenths: 174, reverseFrom: 'now' }
    expect(await s.req('POST', `/api/ib/runs/${id}/settings`, body)).toEqual({ status: 200, body: { orders: 'differ' } })
    const again = await s.req('POST', `/api/ib/runs/${id}/settings`, { ...body, reverseAboveTenths: 174 })
    expect(again.body).toEqual({ orders: 'differ' })
    expect(s.f.sent).toHaveLength(1)
  })
})
