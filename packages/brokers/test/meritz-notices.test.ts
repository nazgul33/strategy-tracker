import { expect, test } from 'bun:test'
import { MERITZ_WS_URL, parseNoticeFrame, subscribeFrame } from '../src/meritz/notices'

const ACCEPT_BODY = {
  user_id: 'sample', acnm: 'Hong Gildong', pros_srno: '0', svc_id: 'OVSMEM20001', acno: '12345678', asno: '01',
  stnd_iscd: 'US89458T4031', iscd_name: 'Some Name', iscd: 'TGL.OQ', ovrs_stck_mrkt_cls_code: '01', symb: 'TGL',
  ovrs_exch_vndr_idno: '0537', crcd: 'USD', byov_unit_qty: '000000000000000001', seln_unit_qty: '000000000000000001',
  dcpn_loeq_ciph: '0004', oder_date: '20261014', oder_no: '1741315', orgl_oder_no: '0', mbcr_oder_time: '204144000',
  deal_cls_code: '1', rctf_cncl_cls_code: '1', aspr_prc: '.688', tlms_aspr_qty: '1', aspr_cond_clcd: '0',
  aspr_type_code: '2', aspr_rfus_reas_code: '', cntg_date: '', cntg_pros_time: '000', cntg_prc: '0.0000', cntg_qty: '0',
  rfus_reas: '', rsln_able_yn: 'Y', loan_date: '', nw_loan_srno: '0000000000', loan_dtl_type_code: '', crdt_adup_oder_yn: '',
}
const FILL_BODY = { ...ACCEPT_BODY, svc_id: 'OVSMEM20007', cntg_date: '20261014', cntg_pros_time: '204144000', cntg_prc: '0.6883', cntg_qty: '1' }
const frame = (body: Record<string, unknown>) => ({ header: { tr_cd: 'ohhts_cntg_exst', tr_key: 'sample' }, body })

function notice(raw: unknown) {
  const f = parseNoticeFrame(typeof raw === 'string' ? raw : JSON.stringify(raw))
  if (f.kind !== 'notice') throw new Error(`expected a notice, got ${JSON.stringify(f)}`)
  return f.notice
}

test('the subscribe frame is exact', () => {
  expect(subscribeFrame('t0k')).toBe('{"header":{"token":"Bearer t0k","tr_type":"1"},"body":{"tr_cd":"ohhts_cntg_exst"}}')
  expect(MERITZ_WS_URL).toBe('wss://openapi.imeritz.com:29443/websocket')
})

test('the accept sample parses with a leading-dot price and no fill', () => {
  expect(notice(frame(ACCEPT_BODY))).toEqual({
    orderNo: '1741315', originalOrderNo: null, orderDate: '2026-10-14', kind: 'new', ticker: 'TGL', side: 'sell',
    shares: 1, price: 6_880n, filledShares: 0, fillPrice: null, refused: false, account: { acno: '12345678', asno: '01' },
  })
})

test('the fill sample parses its fill', () => {
  expect(notice(frame(FILL_BODY))).toMatchObject({ orderNo: '1741315', filledShares: 1, fillPrice: 6_883n, price: 6_880n, kind: 'new' })
})

test('side, kind and the original order number', () => {
  expect(notice(frame({ ...ACCEPT_BODY, deal_cls_code: '2' })).side).toBe('buy')
  expect(notice(frame({ ...ACCEPT_BODY, deal_cls_code: '' })).side).toBeNull()
  expect(notice(frame({ ...ACCEPT_BODY, rctf_cncl_cls_code: '2', orgl_oder_no: '1741300' }))).toMatchObject({ kind: 'modify', originalOrderNo: '1741300' })
  expect(notice(frame({ ...ACCEPT_BODY, rctf_cncl_cls_code: '3', orgl_oder_no: '1741300' }))).toMatchObject({ kind: 'cancel', originalOrderNo: '1741300' })
})

test('a refusal, a market price and a ticker from iscd', () => {
  expect(notice(frame({ ...ACCEPT_BODY, aspr_rfus_reas_code: '0123' })).refused).toBe(true)
  expect(notice(frame({ ...ACCEPT_BODY, rfus_reas: 'no funds' })).refused).toBe(true)
  expect(notice(frame({ ...ACCEPT_BODY, aspr_prc: '0' })).price).toBeNull()
  expect(notice(frame({ ...ACCEPT_BODY, symb: '' })).ticker).toBe('TGL')
})

test('the notice also reads when only the header names the channel', () => {
  const f = parseNoticeFrame(JSON.stringify({ header: { tr_cd: 'ohhts_cntg_exst' }, body: ACCEPT_BODY }))
  expect(f.kind).toBe('notice')
})

test('acnm never reaches the notice', () => {
  const n = notice(frame(FILL_BODY))
  expect(JSON.stringify(n, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain('Hong Gildong')
  expect(Object.keys(n)).not.toContain('acnm')
})

test('an ack, an error and empty frames', () => {
  for (const raw of ['', '{}', '  ', 'not json', '[]', '"x"', null, 7]) expect(parseNoticeFrame(raw)).toEqual({ kind: 'skip' })
  expect(parseNoticeFrame('{"header":{"tr_cd":"ohhts_cntg_exst","rsp_cd":"00000","rsp_msg":"ok"}}')).toEqual({ kind: 'ack' })
  expect(parseNoticeFrame('{"rsp_cd":"WSC00110","rsp_msg":"too many sessions"}')).toEqual({ kind: 'error', code: 'WSC00110', detail: 'too many sessions' })
  expect(parseNoticeFrame('{"header":{"rsp_cd":"WSC00106","rsp_msg":"tr_cd not allowed"}}')).toEqual({ kind: 'error', code: 'WSC00106', detail: 'tr_cd not allowed' })
  expect(parseNoticeFrame('{"header":{"tr_cd":"other_channel"},"body":{"x":"1"}}')).toEqual({ kind: 'skip' })
})

test('NUL bytes and bytes are read, a broken notice is bad-notice', () => {
  expect(parseNoticeFrame(`${JSON.stringify(frame(ACCEPT_BODY))}\u0000`).kind).toBe('notice')
  expect(parseNoticeFrame(new TextEncoder().encode(JSON.stringify(frame(ACCEPT_BODY)))).kind).toBe('notice')
  expect(parseNoticeFrame(JSON.stringify(frame({ ...ACCEPT_BODY, aspr_prc: 'x' })))).toMatchObject({ kind: 'error', code: 'bad-notice' })
  expect(parseNoticeFrame(JSON.stringify(frame({ ...ACCEPT_BODY, oder_no: '' })))).toMatchObject({ kind: 'error', code: 'bad-notice' })
  expect(parseNoticeFrame(JSON.stringify(frame({ ...ACCEPT_BODY, rctf_cncl_cls_code: '9' })))).toMatchObject({ kind: 'error', code: 'bad-notice' })
})
