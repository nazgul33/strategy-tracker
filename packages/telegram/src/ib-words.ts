import { formatUsd } from '@st/core'
import { CATALOG, t, type Lang } from './i18n'

export const px = (price: bigint): string => '$' + formatUsd(price)

/** A catalog word for `prefix-value`, or the value itself when the catalog has none. */
export const word = (prefix: string, value: string, lang: Lang, params?: Record<string, string | number>): string =>
  CATALOG[`${prefix}-${value}`] ? t(`${prefix}-${value}`, lang, params) : value
