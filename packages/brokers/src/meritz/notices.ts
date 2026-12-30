import type { ISODate } from '@st/core'
import { BrokerError } from '../errors'
import { toMyriadths, toShares } from '../numbers'
import type { OrderNotice } from '../types'
import { endOf } from './codes'
import { clean } from './http'

export const MERITZ_WS_URL = 'wss://openapi.imeritz.com:29443/websocket'
const CHANNEL = 'ohhts_cntg_exst'
const SUCCESS = '00000'
const DETAIL_MAX = 300
/** The `svc_id` of the notice Meritz sends when it ends an unfilled order. */
const EXPIRY_SVC_ID = 'OVSMEM20004'
/** The code of a notice that could not be read; the stream keeps its connection for it. */
export const BAD_NOTICE = 'bad-notice'

export type NoticeFrame =
  | { kind: 'ack' }
  | { kind: 'notice'; notice: OrderNotice }
  | { kind: 'error'; code: string; detail: string }
  | { kind: 'skip' }

export function subscribeFrame(token: string): string {
  return JSON.stringify({ header: { token: `Bearer ${token}`, tr_type: '1' }, body: { tr_cd: CHANNEL } })
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function text(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw instanceof ArrayBuffer) return new TextDecoder().decode(raw)
  if (ArrayBuffer.isView(raw)) return new TextDecoder().decode(raw)
  return ''
}

const KINDS = { '1': 'new', '2': 'modify', '3': 'cancel' } as const

function field(body: Obj, key: string): string {
  return clean(body[key])
}

function noticeOf(body: Obj): OrderNotice {
  const orderNo = field(body, 'oder_no')
  if (orderNo === '') throw new BrokerError('parse', BAD_NOTICE, 'a notice without an order number')
  const kind = KINDS[field(body, 'rctf_cncl_cls_code') as keyof typeof KINDS]
  if (!kind) throw new BrokerError('parse', BAD_NOTICE, 'a notice of an unknown kind')
  const original = field(body, 'orgl_oder_no')
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(field(body, 'oder_date'))
  const side = field(body, 'deal_cls_code')
  const symbol = field(body, 'symb') || field(body, 'iscd').replace(/\.[^.]*$/, '')
  const priceText = field(body, 'aspr_prc')
  const price = priceText === '' ? null : toMyriadths(priceText)
  const filled = toShares(field(body, 'cntg_qty') || '0').shares
  const reason = field(body, 'rfus_reas')
  const end = endOf(reason)
  return {
    orderNo,
    originalOrderNo: original === '' || /^0+$/.test(original) ? null : original,
    orderDate: date ? (`${date[1]}-${date[2]}-${date[3]}` as ISODate) : null,
    kind,
    ticker: symbol.toUpperCase(),
    side: side === '1' ? 'sell' : side === '2' ? 'buy' : null,
    shares: toShares(field(body, 'tlms_aspr_qty') || '0').shares,
    price: price === null || price === 0n ? null : price,
    filledShares: filled,
    fillPrice: filled > 0 ? toMyriadths(field(body, 'cntg_prc') || '0') : null,
    refused: field(body, 'aspr_rfus_reas_code') !== '' || (reason !== '' && end === null),
    expired: field(body, 'svc_id') === EXPIRY_SVC_ID || end === 'expired',
    account: { acno: field(body, 'acno'), asno: field(body, 'asno') },
  }
}

/** A frame from the server. The holder's name (`acnm`) is never read. */
export function parseNoticeFrame(raw: unknown): NoticeFrame {
  const source = clean(text(raw))
  if (source === '') return { kind: 'skip' }
  let frame: unknown
  try { frame = JSON.parse(source) } catch { return { kind: 'skip' } }
  if (!isObj(frame)) return { kind: 'skip' }
  const header = isObj(frame.header) ? frame.header : {}
  const body = isObj(frame.body) ? frame.body : null
  const failure = (o: Obj): NoticeFrame => ({ kind: 'error', code: clean(o.rsp_cd).slice(0, 32), detail: clean(o.rsp_msg).slice(0, DETAIL_MAX) })

  if (clean(header.rsp_cd) !== '') return clean(header.rsp_cd) === SUCCESS ? { kind: 'ack' } : failure(header)
  if (clean(frame.rsp_cd) !== '') return clean(frame.rsp_cd) === SUCCESS ? { kind: 'ack' } : failure(frame)
  if (body && (clean(body.tr_cd) === CHANNEL || clean(header.tr_cd) === CHANNEL)) {
    try {
      return { kind: 'notice', notice: noticeOf(body) }
    } catch {
      return { kind: 'error', code: BAD_NOTICE, detail: 'a notice that could not be read' }
    }
  }
  return { kind: 'skip' }
}
