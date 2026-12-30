import { expect, test } from 'bun:test'
import { makeMeritzClient } from '../src/meritz/client'
import { readOrderHistory } from '../src/meritz/history'
import { meritzPlatform } from '../src/meritz/session'
import { ACCOUNT, fakeDeps, fixture, meritzFetch, type MeritzRoute } from './meritz-fetch'

const PATH = '/trading/v1/overseas/orders/history'
const TOKEN: MeritzRoute = { match: '/oauth2/token', body: fixture('token') }
const pages = fixture('orders-history').pages as { data: Record<string, unknown>[] }[]

function open(routes: MeritzRoute[]) {
  const mf = meritzFetch([TOKEN, ...routes])
  return { client: makeMeritzClient(ACCOUNT, fakeDeps({ fetch: mf.fetch })), mf }
}
const history = (): MeritzRoute[] => pages.map((body) => ({ match: PATH, body }))

test('the history read asks for both dates and every side', async () => {
  const mf = meritzFetch([TOKEN, ...history()])
  const session = meritzPlatform.open!(ACCOUNT, fakeDeps({ fetch: mf.fetch }))
  await session.ordersBetween('2026-12-17', '2026-12-19')
  const first = mf.calls.find((c) => c.method === 'GET')!
  expect(first.url.pathname).toBe(PATH)
  expect(Object.fromEntries(first.url.searchParams)).toEqual({
    oder_sta_date: '20261217', oder_fin_date: '20261219', cntg_cls_code: '0', seln_byov_clcd: '0',
  })
})

test('history rows map by decision 22', async () => {
  const { client } = open(history())
  const rows = await readOrderHistory(client, '2026-01-02', '2026-01-02')
  const by = (no: string) => rows.find((r) => r.ref.orderNo === no)!
  expect(by('1')).toMatchObject({
    ref: { orderNo: '1', orderDate: '2026-01-02' }, ticker: 'NVDA', orderExchange: '0537', side: 'buy', type: 'limit', kind: 'new',
    shares: 1, filledShares: 0, status: 'open', price: 1_000_000n, avgFillPrice: null, originalOrderNo: null,
    placedAt: '2026-08-24 11:21:47', fraction: false,
  })
  expect(by('3')).toMatchObject({ side: 'sell', status: 'filled', shares: 2, filledShares: 2, price: 1_015_000n })
  expect(by('4')).toMatchObject({ ticker: 'TSLA', orderExchange: '0321', status: 'refused', refusal: 'Not enough orderable amount' })
  expect(by('6')).toMatchObject({ ticker: 'ABC', orderExchange: '', status: 'open' })
  for (const r of rows) {
    expect(r.fee).toBeNull()
    expect(r.feeParts).toBeNull()
    expect(r.placedAtMs).toBe(Date.parse(`${r.placedAt.replace(' ', 'T')}+09:00`))
  }
  expect(by('1').placedAtMs).toBe(Date.parse('2026-08-24T02:21:47Z'))
})

test('a history row with Done for day reads expired', async () => {
  const row = (no: number, original: number, price: string, kind: string, at: string, reason: string) => ({
    ...pages[0]!.data[0]!, iscd: 'INTC.OQ', seln_byov_clcd: '2', aspr_type_code: '2', oder_date: '20261228', ovrs_stck_oder_stat_cls_code: '0',
    oder_dqty: '1.0000000000', cntg_dqty: '0.0000000000', oder_no: no, orgl_oder_no: original, ovrs_stck_oder_prc: price,
    oder_rctf_cncl_cls_code: kind, oder_exec_ymdh: at, ovrs_stck_rfus_reas: reason,
  })
  const data = [
    row(626067, 626029, '31.00000000', '2', '2026-12-29 08:27:19', 'Client canceled the order'),
    row(626029, 625975, '31.00000000', '1', '2026-12-29 08:27:04', ''),
    row(625975, 0, '30.00000000', '0', '2026-12-29 08:26:46', ''),
    row(620794, 0, '55.00000000', '0', '2026-12-29 07:47:25', 'Done for day'),
  ]
  const { client } = open([{ match: PATH, body: { data, rsp_cd: '5766', tr_cont: '0' } }])
  const o = await readOrderHistory(client, '2026-12-28', '2026-12-28')
  expect(o.map((x) => [x.ref.orderNo, x.status])).toEqual([['626029', 'cancelled'], ['625975', 'cancelled'], ['620794', 'expired']])
  expect(o[2]).toMatchObject({ ticker: 'INTC', refusal: 'Done for day', filledShares: 0, cancelledShares: 0 })
})

test('a history cancel row in state 0 cancels the rest of its target', async () => {
  const target = { ...pages[0]!.data[0]!, oder_dqty: '10.0000000000', cntg_dqty: '4.0000000000' }
  const cancel = { ...pages[1]!.data[2]!, orgl_oder_no: 1, oder_dqty: '10.0000000000' }
  const body = { data: [target, cancel], rsp_cd: '5766', tr_cont: '0' }
  const { client } = open([{ match: PATH, body }])
  const rows = await readOrderHistory(client, '2026-01-02', '2026-01-02')
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ status: 'cancelled', filledShares: 4, cancelledShares: 6 })
})

test('a fractional row is flagged', async () => {
  const frac = { ...pages[0]!.data[0]!, oder_dqty: '1.5000000000' }
  const intg = { ...pages[0]!.data[1]!, entm_onsl_intg_clcd: '30' }
  const { client } = open([{ match: PATH, body: { data: [frac, intg], rsp_cd: '5766', tr_cont: '0' } }])
  expect((await readOrderHistory(client, '2026-01-02', '2026-01-02')).map((r) => r.fraction)).toEqual([true, true])
})

test('a 5820 answer is no rows', async () => {
  const { client } = open([{ match: PATH, body: { rsp_cd: '5820', rsp_msg: 'none', tr_cont: '0' } }])
  expect(await readOrderHistory(client, '2026-01-02', '2026-01-02')).toEqual([])
})
