import { langOf, t as tgT } from '@st/telegram/i18n'
import { broadcastNotice } from '../wire/broadcast'
import type { HttpDeps } from './app'

// One summary per closed run, never one message per order, and none when nothing was open. The owner placed those orders at the broker, so the notice says they are still to cancel there.
export async function announceClosedRun(deps: HttpDeps, run: { id: number; ticker: string }, cancelled: number): Promise<void> {
  if (cancelled === 0) return
  const text = tgT('run-closed-orders-cancelled', langOf(deps.defaultSettings.digestLang), { id: run.id, ticker: run.ticker, count: cancelled })
  await broadcastNotice(
    { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
    run.id, text, { kind: 'run-closed-orders-cancelled' },
  )
}
