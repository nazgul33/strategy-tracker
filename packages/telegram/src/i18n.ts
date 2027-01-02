export type Lang = 'en' | 'ko'

/** A language fixed at construction, or read on every use (the live settings' `lang`). */
export type LangSource = Lang | (() => Lang)
export const langOf = (s: LangSource): Lang => (typeof s === 'function' ? s() : s)

import { BROKER_CATALOG } from './i18n-broker'
import { CAPTURE_CATALOG } from './i18n-capture'
import { CLOSES_CATALOG } from './i18n-closes'
import { DIGEST_CATALOG } from './i18n-digest'
import { IB_CATALOG } from './i18n-ib'
import { IB_ASSUMED_CATALOG } from './i18n-ib-assumed'
import { IB_CAPTURE_CATALOG } from './i18n-ib-capture'
import { IB_DAY_CATALOG } from './i18n-ib-day'
import { IB_TAKE_PROFIT_CATALOG } from './i18n-ib-take-profit'
import { MR_CATALOG } from './i18n-mr'
import { PRICE_BARS_CATALOG } from './i18n-price-bars'
import { SERVER_CATALOG } from './i18n-server'
import { SPLIT_CALENDAR_CATALOG } from './i18n-split-calendar'
import { SPLIT_HOLD_CATALOG } from './i18n-split-holds'
import { SPLIT_PAUSE_CATALOG } from './i18n-split-pause'
import { SPLIT_RECORDED_CATALOG } from './i18n-split-recorded'
import { SPLITS_CATALOG } from './i18n-splits'
import { VR_CATALOG } from './i18n-vr'

export interface MsgEntry { en: string; ko: string }
// The message table is assembled from one catalog per area, in this order.
export const CATALOG = {
  ...DIGEST_CATALOG,
  ...CAPTURE_CATALOG,
  ...MR_CATALOG,
  ...VR_CATALOG,
  ...SPLIT_RECORDED_CATALOG,
  ...IB_CATALOG,
  ...IB_ASSUMED_CATALOG,
  ...IB_DAY_CATALOG,
  ...IB_CAPTURE_CATALOG,
  ...IB_TAKE_PROFIT_CATALOG,
  ...PRICE_BARS_CATALOG,
  ...CLOSES_CATALOG,
  ...SPLIT_CALENDAR_CATALOG,
  ...SPLITS_CATALOG,
  ...SPLIT_HOLD_CATALOG,
  ...SPLIT_PAUSE_CATALOG,
  ...BROKER_CATALOG,
  ...SERVER_CATALOG,
} satisfies Record<string, MsgEntry>

export type MsgKey = keyof typeof CATALOG

/** Whether a code that arrives as data (a stored plan's notice code, a word built from an engine value) is a catalog key. */
export const isMsgKey = (code: string): code is MsgKey => Object.hasOwn(CATALOG, code)

export function t(code: MsgKey, lang: Lang, params?: Record<string, string | number>): string {
  const entry = isMsgKey(code) ? CATALOG[code] : undefined
  const base = entry ? entry[lang] : code
  if (!params) return base
  return base.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''))
}

// Buckets are stored 0-based (Bucket.index, bucket_idx, bucketIndex). Every text shown to
// the operator numbers them from 1, like the web bucket board: pass bucketNo(index) as the
// {bucket} / {index} param, never the raw index.
export function bucketNo(index: number): number {
  return index + 1
}
