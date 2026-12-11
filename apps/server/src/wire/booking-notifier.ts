import { formatUsd } from '@st/core'
import { bucketNo, t } from '@st/telegram/i18n'
import type { Lang } from '@st/telegram/i18n'
import type { BookingNotifier } from '../domain/booking'
import { absDiff, type SellAttribution, type SellLeg } from '../domain/sell-match'
import { broadcastNotice } from './broadcast'

export interface BookingNotifierDeps {
  repos: {
    notificationRepo: { insert(n: { runId: number; chatId: string; text: string }): Promise<unknown> }
    runRepo: { get(id: number): Promise<{ ticker: string } | null> }
  }
  allowedChatIds: string[]
  send: (chatId: string, text: string) => Promise<void>
  lang: Lang
}

type Notice = 'sell-attributed' | 'sibling-cancelled' | 'buy-removed'

// FillBookingDeps.notify for the real server: renders the booking notices and hands
// delivery (rows, per-chat sends, the web-only row, failure logging) to broadcastNotice.
export function makeBookingNotifier(deps: BookingNotifierDeps): BookingNotifier {
  const delivery = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
  const log = (kind: Notice, orderId: number | null) => ({ kind, label: 'booking notice failed:', extra: { orderId } })

  // A price leg's words follow the rule that decided: the screenshot's order values (not the fill price) are
  // what an order-price or ordered-shares pick was made on, so the leg shows its distance from the order price, or (ordered-shares) its limit and share count.
  const legText = (leg: SellLeg, a: SellAttribution): string => {
    const byShares = a.rule === 'ordered-shares'
    if (leg.kind === 'market_sell') return t(byShares ? 'sell-attributed-alt-market-shares' : 'sell-attributed-alt-market', deps.lang, { bucket: bucketNo(leg.bucketIdx), leg: t('leg-market_sell', deps.lang), legShares: leg.shares })
    const p = { bucket: bucketNo(leg.bucketIdx), leg: t(`leg-${leg.kind}`, deps.lang), limit: formatUsd(leg.limitPrice), legShares: leg.shares }
    if (a.rule === 'order-price' && a.order?.price != null) return t('sell-attributed-alt-order-price', deps.lang, { ...p, distance: formatUsd(absDiff(leg.limitPrice, a.order.price)) })
    if (a.rule === 'ordered-shares') return t('sell-attributed-alt-limit', deps.lang, p)
    return t('sell-attributed-alt', deps.lang, { ...p, distance: formatUsd(leg.distance) })
  }

  async function runParams(runId: number): Promise<{ id: number; ticker: string }> {
    try {
      const run = await deps.repos.runRepo.get(runId)
      return { id: runId, ticker: run?.ticker ?? '?' }
    } catch (e) {
      // The notice may ask the operator to cancel a live broker order: never lose it to a lookup failure.
      console.error('booking notice run lookup failed:', runId, String(e))
      return { id: runId, ticker: '?' }
    }
  }

  return {
    siblingCancelled: async (runId, order) => {
      const params = { ...(await runParams(runId)), bucket: bucketNo(order.bucketIdx), leg: t(`leg-${order.kind}`, deps.lang) }
      const text = order.kind === 'market_sell'
        ? t('sibling-cancelled-market', deps.lang, params)
        : t('sibling-cancelled', deps.lang, { ...params, limit: formatUsd(order.limitPrice) })
      await broadcastNotice(delivery, runId, text, log('sibling-cancelled', order.id))
    },
    buyRemoved: async (runId, order) => {
      const params = { ...(await runParams(runId)), bucket: bucketNo(order.bucketIdx), leg: t(`leg-${order.kind}`, deps.lang) }
      const text = order.kind === 'market_sell'
        ? t('buy-removed-cancelled-market', deps.lang, params)
        : t('buy-removed-cancelled', deps.lang, { ...params, limit: formatUsd(order.limitPrice) })
      await broadcastNotice(delivery, runId, text, log('buy-removed', order.id))
    },
    sellAttributed: async (runId, attribution) => {
      const text = t('sell-attributed', deps.lang, {
        ...(await runParams(runId)),
        shares: attribution.shares,
        price: formatUsd(attribution.price),
        chosen: legText(attribution.chosen, attribution),
        alts: attribution.alternatives.map((l) => legText(l, attribution)).join('; '),
        why: t(`sell-attributed-why-${attribution.rule}`, deps.lang, {
          shares: attribution.shares,
          orderPrice: attribution.order?.price != null ? formatUsd(attribution.order.price) : '',
          orderedShares: attribution.order?.shares ?? '',
        }),
      })
      await broadcastNotice(delivery, runId, text, log('sell-attributed', null))
    },
  }
}
