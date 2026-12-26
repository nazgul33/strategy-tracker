import { parseUsd } from '@st/core/money'
import { makeBookingNotifier } from '../src/wire/mr-booking-notifier'
import type { Lang } from '@st/telegram/i18n'
import type { OrderRow, SellAttribution } from '../src/domain/mr/sell-match'

export const WHY_PRICE = 'More than one order of this type could have filled; the one whose price is nearest the fill price was chosen.'

export const attribution: SellAttribution = {
  shares: 10,
  price: parseUsd('96.50'),
  rule: 'price',
  chosen: { orderId: 11, bucketIdx: 0, kind: 'stop_sell', limitPrice: parseUsd('97.00'), distance: parseUsd('0.50'), shares: 10 },
  alternatives: [
    { orderId: 12, bucketIdx: 1, kind: 'sell_loc', limitPrice: parseUsd('92.00'), distance: parseUsd('4.50'), shares: 10 },
    { orderId: 13, bucketIdx: 2, kind: 'stop_sell', limitPrice: parseUsd('102.00'), distance: parseUsd('5.50'), shares: 10 },
  ],
}

export const orderedShares: SellAttribution = {
  shares: 4,
  price: parseUsd('96.50'),
  rule: 'ordered-shares',
  order: { price: null, shares: 10 },
  chosen: { orderId: 51, bucketIdx: 0, kind: 'stop_sell', limitPrice: parseUsd('97.00'), distance: parseUsd('0.50'), shares: 10 },
  alternatives: [
    { orderId: 52, bucketIdx: 1, kind: 'stop_sell', limitPrice: parseUsd('96.60'), distance: parseUsd('0.10'), shares: 4 },
    { orderId: 53, bucketIdx: 2, kind: 'market_sell', shares: 7 },
  ],
}

export const text = `ℹ️ Run #7 AAPL: sell 10 sh @ $96.50 was booked to bucket 1 stop ($97.00, $0.50 away). Also possible: bucket 2 target ($92.00, $4.50 away); bucket 3 stop ($102.00, $5.50 away). ${WHY_PRICE}`

export function harness(allowedChatIds: string[], failFor?: string, lang: Lang = 'en') {
  const rows: Array<{ runId: number; chatId: string; text: string }> = []
  const sent: Array<{ chatId: string; text: string }> = []
  const notifier = makeBookingNotifier({
    repos: {
      notificationRepo: { insert: async (n) => { rows.push(n) } },
      runRepo: { get: async (id: number) => (id === 7 ? { ticker: 'AAPL' } : null) },
    },
    allowedChatIds,
    send: async (chatId, t) => {
      if (chatId === failFor) throw new Error('telegram-down')
      sent.push({ chatId, text: t })
    },
    lang,
  })
  return { notifier, rows, sent }
}

export const order = (o: Pick<OrderRow, 'kind' | 'bucketIdx' | 'limitPrice'>, runId = 7): OrderRow =>
  ({ id: 12, runId, tradeDate: '2026-11-10', shares: 10, status: 'cancelled', ...o })
