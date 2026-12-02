import type { ISODate } from '@st/calendar'
import { t } from '@st/telegram/i18n'
import type { DayDeps } from '../pipeline/day'
import { broadcastNotice } from './broadcast'

/**
 * Tells the owner that a ticker's candles will be removed on `removeOn` (kind `price-bars-removal`, through `broadcastNotice`: the allowed
 * chats and the notices feed). True when the broadcast recorded a copy, so that a message that reached nobody is tried again by the next
 * check. Never throws.
 */
export async function tellBarRemoval(deps: DayDeps, m: { ticker: string; lastUse: ISODate; removeOn: ISODate }): Promise<boolean> {
  try {
    const { recorded } = await broadcastNotice(
      { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
      null, t('bars-removal', deps.digestLang, { ticker: m.ticker, date: m.removeOn, lastUse: m.lastUse }),
      { kind: 'price-bars-removal', label: '[price-bars] removal notice failed:' },
    )
    return recorded >= 1
  } catch (e) {
    console.error('[price-bars] removal notice failed:', String(e))
    return false
  }
}
