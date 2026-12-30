import { expect, test } from 'bun:test'
import { makeMeritzClient } from '../src/meritz/client'
import { readCash, readExecutions, readHoldings, readReservations, readTodayOrders } from '../src/meritz/reads'
import { ACCOUNT, fakeDeps, fixture, meritzFetch, type MeritzRoute } from './meritz-fetch'

const TOKEN: MeritzRoute = { match: '/oauth2/token', body: fixture('token') }

function open(routes: MeritzRoute[]) {
  const mf = meritzFetch([TOKEN, ...routes])
  const deps = fakeDeps({ fetch: mf.fetch })
  return { client: makeMeritzClient(ACCOUNT, deps), mf, deps }
}

test('cash reads the USD row with intg_marg_iqry_yn=N', async () => {
  const { client, mf } = open([{ match: '/trading/v1/overseas/orders/estimate', body: fixture('estimate') }])
  expect(await readCash(client)).toEqual({ usdOrderable: 100_000_000n })
  expect(mf.calls[1]!.url.search).toContain('intg_marg_iqry_yn=N')
})

test('cash is 0 and logged when there is no USD row', async () => {
  const body = { rsp_cd: '5820', rsp_msg: 'none', tr_cont: '0' }
  const { client, deps } = open([{ match: '/trading/v1/overseas/orders/estimate', body }])
  expect(await readCash(client)).toEqual({ usdOrderable: 0n })
  expect(deps.lines).toContain('cash: no USD row')
})

test('fractional and loan rows', async () => {
  const { client } = open([{ match: '/accounts/v1/me/overseas/holdings', body: fixture('holdings-mixed') }])
  const h = await readHoldings(client)
  expect(h).toEqual([
    { ticker: 'AAPL', orderExchange: '0537', kind: 'normal', shares: 10, sellable: 8, fraction: false },
    { ticker: 'AAPL', orderExchange: '0537', kind: 'fractional', shares: 0, sellable: 0, fraction: true },
    { ticker: 'TQQQ', orderExchange: '0537', kind: 'loan', shares: 3, sellable: 3, fraction: false },
  ])
})

test('holdings group rows of one ticker and kind, sum whole parts and skip unknown kinds', async () => {
  const rows = fixture('holdings-mixed').data as Record<string, unknown>[]
  const second = { ...rows[0]!, rmnd_dqty: '2.5000000000', seln_able_dqty: '2.0000000000' }
  const odd = { ...rows[0]!, rmnd_clcd: '9' }
  const body = { data: [rows[0], second, odd], rsp_cd: '5766', tr_cont: '0' }
  const { client, deps } = open([{ match: '/accounts/v1/me/overseas/holdings', body }])
  expect(await readHoldings(client)).toEqual([
    { ticker: 'AAPL', orderExchange: '0537', kind: 'normal', shares: 12, sellable: 10, fraction: true },
  ])
  expect(deps.lines.some((l) => l.includes('rmnd_clcd 9'))).toBe(true)
})

test("today's orders map type, status, money and refs", async () => {
  const { client, mf } = open([{ match: '/trading/v1/overseas/orders/today', body: fixture('orders-today') }])
  const o = await readTodayOrders(client)
  expect(o).toHaveLength(4)
  expect(o[0]).toMatchObject({
    ref: { orderNo: '1234', orderDate: '2026-12-21' }, originalOrderNo: null, ticker: 'AAPL', orderExchange: '0537', side: 'buy',
    type: 'loc', kind: 'new', status: 'filled', price: 501_234n, avgFillPrice: 501_000n, filledAmount: 5_010_000n, fee: 2_500n,
    shares: 10, filledShares: 10, cancelledShares: 0, refusal: null, placedAt: '2026-12-21 09:30:05', placedAtMs: Date.parse('2026-12-21T00:30:05Z'), fraction: false,
  })
  expect(o[1]).toMatchObject({ side: 'sell', type: 'limit', status: 'partly', shares: 10, filledShares: 4, price: 605_000n, avgFillPrice: 605_000n })
  expect(o[2]).toMatchObject({ status: 'refused', refusal: 'Not enough orderable amount', avgFillPrice: null, filledAmount: 0n })
  expect(o[3]).toMatchObject({ type: 'market', status: 'open', shares: 10, fraction: true, price: null, avgFillPrice: null })
})

// Meritz answers `5820` (nothing) to a today read without `cntg_cls_code`.
test("today's orders ask for every state and both sides", async () => {
  const { client, mf } = open([{ match: '/trading/v1/overseas/orders/today', body: fixture('orders-today') }])
  await readTodayOrders(client)
  expect(mf.calls[1]!.url.search).toBe('?cntg_cls_code=0&seln_byov_clcd=0')
})

const REJECTED = 'Broker Rejected: The current time does not support this order type.'

// An unfilled INTC buy limit row of today's list, as recorded on the account.
const intc = (over: Record<string, unknown>) => ({
  ...(fixture('orders-today').data as Record<string, unknown>[])[0]!, iscd: 'INTC.OQ', ovrs_stck_symb_iscd: 'INTC', seln_byov_clcd: '2',
  aspr_type_code: '2', oder_date: '20261228', ovrs_stck_oder_stat_cls_code: '0', odqt: 1, cntg_qty: 0, cntg_crnc_prc: '0.00000000',
  cntg_camt: '0.0000', ...over,
})

async function todayOf(rows: Record<string, unknown>[]) {
  const { client } = open([{ match: '/trading/v1/overseas/orders/today', body: { data: rows, rsp_cd: '5766', tr_cont: '0' } }])
  return readTodayOrders(client)
}

test('an order Meritz ended reads expired, and a modified order still reads cancelled', async () => {
  const row = (
    no: number, original: number, price: string, ncnt: number, cncl: number, rctf: number, kind: string, at: string, reason: string,
  ) => intc({
    oder_no: no, orgl_oder_no: original, ovrs_stck_oder_prc: price, ncnt_qty: ncnt, cncl_cnfr_qty: cncl, rctf_cnfr_qty: rctf,
    oder_rctf_cncl_cls_code: kind, oder_exec_ymdh: at, ovrs_stck_rfus_reas: reason,
  })
  const ended = row(620794, 0, '55.00000000', 0, 0, 0, '0', '2026-12-29 07:47:25', 'Done for day')
  const o = await todayOf([
    row(626067, 626029, '31.00000000', 0, 1, 0, '2', '2026-12-29 08:27:19', 'Client canceled the order'),
    row(626029, 625975, '31.00000000', 0, 0, 1, '1', '2026-12-29 08:27:04', ''),
    row(625975, 0, '30.00000000', 0, 0, 0, '0', '2026-12-29 08:26:46', ''),
    ended,
  ])
  expect(o.map((x) => [x.ref.orderNo, x.status])).toEqual([['626029', 'cancelled'], ['625975', 'cancelled'], ['620794', 'expired']])
  expect(o[2]).toMatchObject({
    status: 'expired', refusal: 'Done for day', filledShares: 0, cancelledShares: 0, ref: { orderNo: '620794', orderDate: '2026-12-28' },
  })
  expect(await todayOf([{ ...ended, ncnt_qty: 1, ovrs_stck_rfus_reas: '' }])).toMatchObject([{ status: 'open' }])
})

test('an unfilled limit-on-close order reads expired after the close, and a refused cancel row changes nothing', async () => {
  const row = (no: number, original: number, kind: string, stat: string, reason: string) => intc({
    oder_no: no, orgl_oder_no: original, oder_date: '20261229', aspr_type_code: '5', oder_cond_cls_code: '7', ovrs_stck_oder_prc: '30.00000000',
    ncnt_qty: 0, cncl_cnfr_qty: 0, oder_rctf_cncl_cls_code: kind, ovrs_stck_oder_stat_cls_code: stat, ovrs_stck_rfus_reas: reason,
  })
  const closed = row(1166710, 0, '0', '0', 'Market is closed')
  const o = await todayOf([row(1170065, 0, '0', '1', REJECTED), row(1167688, 1166710, '2', '1', REJECTED), closed])
  expect(o).toHaveLength(3)
  expect(o[0]).toMatchObject({ ref: { orderNo: '1170065' }, status: 'refused', refusal: REJECTED })
  expect(o[1]).toMatchObject({ ref: { orderNo: '1167688' }, kind: 'cancel', status: 'refused' })
  expect(o[2]).toMatchObject({ ref: { orderNo: '1166710' }, status: 'expired', type: 'loc', refusal: 'Market is closed', cancelledShares: 0 })
  expect(await todayOf([{ ...closed, ncnt_qty: 1, ovrs_stck_rfus_reas: '' }])).toMatchObject([{ status: 'open' }])
})

test('the fee is commission plus local costs', async () => {
  const rows = fixture('orders-today').data as Record<string, unknown>[]
  const sell = { ...rows[1]!, oder_cfee: '0.0512', acpl_oder_cexpn: '0.0040' }
  const bare = { ...rows[1]!, oder_cfee: undefined, acpl_oder_cexpn: undefined }
  const half = { ...rows[1]!, oder_cfee: '0.0512', acpl_oder_cexpn: undefined }
  const { client } = open([{ match: '/trading/v1/overseas/orders/today', body: { data: [sell, bare, half], rsp_cd: '5766', tr_cont: '0' } }])
  const o = await readTodayOrders(client)
  expect(o[0]).toMatchObject({ fee: 552n, feeParts: { commission: 512n, local: 40n } })
  expect(o[1]!.fee).toBeNull()
  expect(o[1]!.feeParts).toBeNull()
  expect(o[2]).toMatchObject({ fee: 512n, feeParts: { commission: 512n, local: null } })
})

test('a data that is not an array is a parse error', async () => {
  const { client } = open([{ match: '/accounts/v1/me/overseas/holdings', body: { rsp_cd: '5766', tr_cont: '0', data: { rmnd_clcd: '1' } } }])
  await expect(readHoldings(client)).rejects.toMatchObject({ kind: 'parse' })
})

test('a 2xx answer with an error code and no data is refused with that code', async () => {
  const { client } = open([{ match: '/trading/v1/overseas/orders/today', body: { rsp_cd: 'IGW50004', rsp_msg: 'bad' } }])
  await expect(readTodayOrders(client)).rejects.toMatchObject({ kind: 'refused', code: 'IGW50004' })
})

test('a 5820 answer with no data is no rows', async () => {
  const { client } = open([{ match: '/trading/v1/overseas/orders/today', body: { rsp_cd: '5820', rsp_msg: 'none', tr_cont: '0' } }])
  expect(await readTodayOrders(client)).toEqual([])
})

test('a modify row keeps its original order number', async () => {
  const rows = fixture('orders-today').data as Record<string, unknown>[]
  const row = { ...rows[1]!, oder_no: 1300, orgl_oder_no: 1235, oder_rctf_cncl_cls_code: '1' }
  const { client } = open([{ match: '/trading/v1/overseas/orders/today', body: { data: [row], rsp_cd: '5766', tr_cont: '0' } }])
  expect(await readTodayOrders(client)).toMatchObject([{ originalOrderNo: '1235', kind: 'modify' }])
})

test('executions skip cntg_no 0 and send the compact date', async () => {
  const { client, mf } = open([{ match: '/trading/v1/overseas/orders/detail', body: fixture('orders-detail') }])
  const e = await readExecutions(client, { orderNo: '1234', orderDate: '2026-12-21' })
  expect(mf.calls[1]!.url.search).toBe('?oder_sta_date=20261221&oder_no=1234')
  expect(e).toEqual([
    { execNo: '1', orderNo: '1234', shares: 4, price: 501_000n, amount: 2_004_000n, filledAt: '2026-12-21 15:59:58', filledAtMs: Date.parse('2026-12-21T06:59:58Z'), fraction: false },
    { execNo: '2', orderNo: '1234', shares: 6, price: 501_000n, amount: 3_006_000n, filledAt: '2026-12-21 15:59:59', filledAtMs: Date.parse('2026-12-21T06:59:59Z'), fraction: false },
  ])
})

test('reservations send the query and map the row', async () => {
  const { client, mf } = open([{ match: '/trading/v1/overseas/reserved-orders', body: fixture('reserved-orders') }])
  const r = await readReservations(client, '2026-12-21', '2026-12-31')
  const q = mf.calls[1]!.url.searchParams
  expect(Object.fromEntries(q)).toEqual({
    iqry_sta_date: '20261221', iqry_fin_date: '20261231', seln_byov_clcd: '0', iqry_cls_code: '1', iqry_idnt_clcd: '0', oder_rsev_cls_code: '0',
  })
  expect(r).toHaveLength(1)
  expect(r[0]).toMatchObject({
    ref: { reservationNo: '7', date: '2026-12-21' }, ticker: 'AAPL', orderExchange: '0537', side: 'buy', type: 'loc', price: 501_234n,
    kind: 'period-remaining', submitAt: 'close-10', firstDay: '2026-12-21', lastDay: '2026-12-31', shares: 10, filledShares: 3,
    cancellable: true, cancelled: false, fraction: false,
  })
})
