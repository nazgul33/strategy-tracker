import { formatUsd } from '@st/core'
import { isMsgKey, t, type Lang } from './i18n'
import type { IbOrderLine } from './ib-views'

export const px = (price: bigint): string => '$' + formatUsd(price)

/** A catalog word for `prefix-value`, or the value itself when the catalog has none. */
export const word = (prefix: string, value: string, lang: Lang, params?: Record<string, string | number>): string => {
  const code = `${prefix}-${value}`
  return isMsgKey(code) ? t(code, lang, params) : value
}

export function orderLine(o: IbOrderLine, lang: Lang): string {
  const remarks = o.remarks.length ? t('ib-order-remarks', lang, { list: o.remarks.map((r) => word('ib-remark', r, lang)).join('; ') }) : ''
  const params = { side: t(`ib-side-${o.side}`, lang), shares: o.shares, type: t(`ib-type-${o.type}`, lang), kind: word('ib-kind', o.kind, lang), remarks }
  return o.price === null ? t('ib-order-line-market', lang, params) : t('ib-order-line', lang, { ...params, price: px(o.price) })
}
