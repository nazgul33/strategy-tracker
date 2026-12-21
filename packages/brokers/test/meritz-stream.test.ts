import { expect, test } from 'bun:test'
import { BrokerError } from '../src/errors'
import { subscribeFrame } from '../src/meritz/notices'
import { BACKOFF_MS, openNoticeStream, SESSION_LIMIT_BACKOFF_MS } from '../src/meritz/stream'
import type { NoticeHandlers, OrderNotice } from '../src/types'
import { fakeSockets, until } from './fake-socket'

const NOTICE_BODY = {
  iscd: 'TGL.OQ', symb: 'TGL', acno: '12345678', asno: '01', oder_date: '20261014', oder_no: '1741315', orgl_oder_no: '0',
  deal_cls_code: '2', rctf_cncl_cls_code: '1', aspr_prc: '.688', tlms_aspr_qty: '1', aspr_rfus_reas_code: '', rfus_reas: '',
  cntg_prc: '0.0000', cntg_qty: '0',
}

function setup(over: { token?: () => Promise<string> } = {}) {
  const { WebSocket, sockets } = fakeSockets()
  const sleeps: number[] = []
  const lines: string[] = []
  const events: string[] = []
  const notices: OrderNotice[] = []
  const troubles: { code: string; detail: string }[] = []
  let n = 0
  const handlers: NoticeHandlers = {
    notice: (x) => notices.push(x),
    state: (s) => events.push(s),
    trouble: (t) => troubles.push(t),
  }
  const stream = openNoticeStream({
    WebSocket,
    token: over.token ?? (async () => `tok${++n}`),
    sleep: async (ms) => { sleeps.push(ms) },
    log: (l) => lines.push(l),
  }, handlers)
  return { stream, sockets, sleeps, lines, events, notices, troubles }
}

test('the backoff table', () => {
  expect(BACKOFF_MS).toEqual([1_000, 2_000, 5_000, 10_000, 30_000, 60_000])
  expect(SESSION_LIMIT_BACKOFF_MS).toBe(600_000)
})

test('subscribes on open and reports up on the ack', async () => {
  const t = setup()
  await until(() => t.sockets.length === 1, 'a socket')
  expect(t.sockets[0]!.url).toBe('wss://openapi.imeritz.com:29443/websocket')
  expect(t.sockets[0]!.sent).toEqual([])
  t.sockets[0]!.open()
  expect(t.sockets[0]!.sent).toEqual([subscribeFrame('tok1')])
  expect(t.events).toEqual([])
  t.sockets[0]!.ack()
  expect(t.events).toEqual(['up'])
  t.sockets[0]!.message({ header: { tr_cd: 'ohhts_cntg_exst' }, body: NOTICE_BODY })
  expect(t.notices).toHaveLength(1)
  expect(t.notices[0]).toMatchObject({ orderNo: '1741315', side: 'buy', price: 6_880n })
  t.sockets[0]!.message('')
  t.sockets[0]!.drop()
  expect(t.events).toEqual(['up', 'down'])
  await t.stream.close()
})

test('resubscribes after a reconnect with the backoff in order', async () => {
  const t = setup()
  for (let i = 0; i < 4; i++) {
    await until(() => t.sockets.length === i + 1, `socket ${i + 1}`)
    t.sockets[i]!.open()
    expect(t.sockets[i]!.sent).toEqual([subscribeFrame(`tok${i + 1}`)])
    if (i < 3) t.sockets[i]!.drop()
  }
  expect(t.sleeps).toEqual([1_000, 2_000, 5_000])
  await t.stream.close()
})

test('the last backoff repeats', async () => {
  const t = setup()
  for (let i = 0; i < 8; i++) {
    await until(() => t.sockets.length === i + 1, `socket ${i + 1}`)
    t.sockets[i]!.drop()
  }
  await until(() => t.sleeps.length === 8, 'eight sleeps')
  expect(t.sleeps).toEqual([1_000, 2_000, 5_000, 10_000, 30_000, 60_000, 60_000, 60_000])
  await t.stream.close()
})

test('the backoff resets after an ack', async () => {
  const t = setup()
  await until(() => t.sockets.length === 1)
  t.sockets[0]!.open(); t.sockets[0]!.drop()
  await until(() => t.sockets.length === 2)
  t.sockets[1]!.open(); t.sockets[1]!.drop()
  await until(() => t.sockets.length === 3)
  t.sockets[2]!.open(); t.sockets[2]!.ack(); t.sockets[2]!.drop()
  await until(() => t.sockets.length === 4)
  t.sockets[3]!.open(); t.sockets[3]!.drop()
  await until(() => t.sleeps.length === 4)
  expect(t.sleeps).toEqual([1_000, 2_000, 1_000, 2_000])
  await t.stream.close()
})

test('WSC00110 is reported once and waits ten minutes', async () => {
  const t = setup()
  await until(() => t.sockets.length === 1)
  t.sockets[0]!.open()
  t.sockets[0]!.message({ rsp_cd: 'WSC00110', rsp_msg: 'session limit' })
  await until(() => t.sockets.length === 2)
  t.sockets[1]!.open()
  t.sockets[1]!.message({ rsp_cd: 'WSC00110', rsp_msg: 'session limit' })
  await until(() => t.sleeps.length === 2)
  expect(t.sleeps).toEqual([SESSION_LIMIT_BACKOFF_MS, SESSION_LIMIT_BACKOFF_MS])
  expect(t.troubles).toEqual([{ code: 'WSC00110', detail: 'session limit' }])
  await until(() => t.sockets.length === 3)
  t.sockets[2]!.open(); t.sockets[2]!.ack()
  t.sockets[2]!.message({ rsp_cd: 'WSC00110', rsp_msg: 'session limit' })
  expect(t.troubles).toHaveLength(2)
  await t.stream.close()
})

test('another error is reported once and reconnects with the plain backoff, a bad notice stays connected', async () => {
  const t = setup()
  await until(() => t.sockets.length === 1)
  t.sockets[0]!.open()
  t.sockets[0]!.message({ header: { rsp_cd: 'EGW00121', rsp_msg: 'token not valid' } })
  await until(() => t.sockets.length === 2)
  expect(t.sleeps).toEqual([1_000])
  expect(t.troubles).toEqual([{ code: 'EGW00121', detail: 'token not valid' }])
  t.sockets[1]!.open(); t.sockets[1]!.ack()
  t.sockets[1]!.message({ header: { tr_cd: 'ohhts_cntg_exst' }, body: { ...NOTICE_BODY, oder_no: '' } })
  expect(t.sockets[1]!.closedByClient).toBe(false)
  expect(t.troubles.map((x) => x.code)).toEqual(['EGW00121', 'bad-notice'])
  await t.stream.close()
})

test('close stops reconnecting', async () => {
  const t = setup()
  await until(() => t.sockets.length === 1)
  t.sockets[0]!.open(); t.sockets[0]!.ack()
  await t.stream.close()
  expect(t.sockets[0]!.closedByClient).toBe(true)
  expect(t.events).toEqual(['up'])
  await new Promise((r) => setTimeout(r, 20))
  expect(t.sockets).toHaveLength(1)
  await t.stream.close()
})

test('close during the backoff does not reconnect', async () => {
  const { WebSocket, sockets } = fakeSockets()
  let wake: (() => void) | null = null
  const stream = openNoticeStream({
    WebSocket, token: async () => 'tok', log: () => {}, sleep: () => new Promise<void>((r) => { wake = r }),
  }, { notice: () => {}, state: () => {}, trouble: () => {} })
  await until(() => sockets.length === 1)
  sockets[0]!.drop()
  await until(() => wake !== null, 'the backoff')
  await stream.close()
  ;(wake as (() => void) | null)?.()
  await new Promise((r) => setTimeout(r, 20))
  expect(sockets).toHaveLength(1)
})

test('a fresh token is asked for on each connect', async () => {
  const asked: string[] = []
  let n = 0
  const t = setup({ token: async () => { asked.push(`call${++n}`); return `T${n}` } })
  await until(() => t.sockets.length === 1)
  t.sockets[0]!.open(); t.sockets[0]!.drop()
  await until(() => t.sockets.length === 2)
  t.sockets[1]!.open()
  expect(asked).toEqual(['call1', 'call2'])
  expect(t.sockets[0]!.sent).toEqual([subscribeFrame('T1')])
  expect(t.sockets[1]!.sent).toEqual([subscribeFrame('T2')])
  await t.stream.close()
})

test('a token that cannot be had is a backoff and a trouble, not a crash', async () => {
  let n = 0
  const t = setup({ token: async () => { if (++n === 1) throw new BrokerError('login', 'EGW00103', 'bad key'); return 'ok' } })
  await until(() => t.sockets.length === 1)
  expect(t.sleeps).toEqual([1_000])
  expect(t.troubles).toEqual([{ code: 'EGW00103', detail: 'bad key' }])
  await t.stream.close()
})

test('the log names codes and never the frame or the token', async () => {
  const t = setup()
  await until(() => t.sockets.length === 1)
  t.sockets[0]!.open()
  t.sockets[0]!.message({ rsp_cd: 'WSC00110', rsp_msg: 'tok1 secret text' })
  t.sockets[0]!.message({ header: { tr_cd: 'ohhts_cntg_exst' }, body: { ...NOTICE_BODY, acnm: 'Hong Gildong' } })
  await until(() => t.sockets.length === 2)
  const all = t.lines.join('\n')
  expect(all).toContain('WSC00110')
  for (const secret of ['tok1', 'secret text', 'Hong Gildong', '12345678']) expect(all).not.toContain(secret)
  await t.stream.close()
})
