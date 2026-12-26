import { formatUsd } from '@st/core'
import { bucketNo, isMsgKey, langOf, t } from '@st/telegram/i18n'
import type { Lang, LangSource } from '@st/telegram/i18n'
import type { BookingNotifier } from '../domain/mr/booking'
import { absDiff, type SellAttribution, type SellLeg } from '../domain/mr/sell-match'
import { broadcastNotice } from './broadcast'

export interface BookingNotifierDeps {
  repos: {
    notificationRepo: { insert(n: { runId: number; chatId: string; text: string }): Promise<unknown> }
    runRepo: { get(id: number): Promise<{ ticker: string } | null> }
  }
  allowedChatIds: string[]
  send: (chatId: string, text: string) => Promise<void>
  lang: LangSource
}

// A stored order's kind is a plain string: a kind with a leg word reads as that word, any other as its raw key, as before.
function legWord(kind: string, lang: Lang): string {
  const key = `leg-${kind}`
  return isMsgKey(key) ? t(key, lang) : key
}

type Notice = 'sell-attributed' | 'sibling-cancelled' | 'buy-removed'

// FillBookingDeps.notify for the real server: renders the booking notices and hands
// delivery (rows, per-chat sends, the web-only row, failure logging) to broadcastNotice.
export function makeBookingNotifier(deps: BookingNotifierDeps): BookingNotifier {
  const delivery = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
  const log = (kind: Notice, orderId: number | null) => ({ kind, label: 'booking notice failed:', extra: { orderId } })

  // A price leg's words follow the rule that decided: the screenshot's order values (not the fill price) are
  // what an order-price or ordered-shares pick was made on, so the leg shows its distance from the order price, or (ordered-shares) its limit and share count.
  const legText = (leg: SellLeg, a: SellAttribution, lang: Lang): string => {
    const byShares = a.rule === 'ordered-shares'
    if (leg.kind === 'market_sell') return t(byShares ? 'sell-attributed-alt-market-shares' : 'sell-attributed-alt-market', lang, { bucket: bucketNo(leg.bucketIdx), leg: t('leg-market_sell', lang), legShares: leg.shares })
    const p = { bucket: bucketNo(leg.bucketIdx), leg: t(`leg-${leg.kind}`, lang), limit: formatUsd(leg.limitPrice), legShares: leg.shares }
    if (a.rule === 'order-price' && a.order?.price != null) return t('sell-attributed-alt-order-price', lang, { ...p, distance: formatUsd(absDiff(leg.limitPrice, a.order.price)) })
    if (a.rule === 'ordered-shares') return t('sell-attributed-alt-limit', lang, p)
    return t('sell-attributed-alt', lang, { ...p, distance: formatUsd(leg.distance) })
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
      const lang = langOf(deps.lang)
      const params = { ...(await runParams(runId)), bucket: bucketNo(order.bucketIdx), leg: legWord(order.kind, lang) }
      const text = order.kind === 'market_sell'
        ? t('sibling-cancelled-market', lang, params)
        : t('sibling-cancelled', lang, { ...params, limit: formatUsd(order.limitPrice) })
      await broadcastNotice(delivery, runId, text, log('sibling-cancelled', order.id))
    },
    buyRemoved: async (runId, order) => {
      const lang = langOf(deps.lang)
      const params = { ...(await runParams(runId)), bucket: bucketNo(order.bucketIdx), leg: legWord(order.kind, lang) }
      const text = order.kind === 'market_sell'
        ? t('buy-removed-cancelled-market', lang, params)
        : t('buy-removed-cancelled', lang, { ...params, limit: formatUsd(order.limitPrice) })
      await broadcastNotice(delivery, runId, text, log('buy-removed', order.id))
    },
    sellAttributed: async (runId, attribution) => {
      const lang = langOf(deps.lang)
      const text = t('sell-attributed', lang, {
        ...(await runParams(runId)),
        shares: attribution.shares,
        price: formatUsd(attribution.price),
        chosen: legText(attribution.chosen, attribution, lang),
        alts: attribution.alternatives.map((l) => legText(l, attribution, lang)).join('; '),
        why: t(`sell-attributed-why-${attribution.rule}`, lang, {
          shares: attribution.shares,
          orderPrice: attribution.order?.price != null ? formatUsd(attribution.order.price) : '',
          orderedShares: attribution.order?.shares ?? '',
        }),
      })
      await broadcastNotice(delivery, runId, text, log('sell-attributed', null))
    },
  }
}
