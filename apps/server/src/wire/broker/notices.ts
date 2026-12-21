import { formatUsd } from '@st/core'
import { buildBrokerRouteKeyboard, platformName, renderFillsWaiting, renderLateFill, renderRouteQuestion } from '@st/telegram/broker'
import { langOf, type Lang, type LangSource } from '@st/telegram/i18n'
import { avgPriceOf } from '../../domain/broker/run-broker-wire'
import { candidatesFor } from '../../domain/broker/routing'
import type { BrokerAccountRepo, BrokerFillRepo, BrokerOrderRepo, RunBrokerRepo } from '../../domain/broker/repo-types'
import { broadcastNotice, type BroadcastDeps } from '../broadcast'

export interface NoticeRepos {
  notificationRepo: BroadcastDeps['notificationRepo']
  brokerOrderRepo: Pick<BrokerOrderRepo, 'get'>
  brokerFillRepo: Pick<BrokerFillRepo, 'forOrder'>
  runBrokerRepo: Pick<RunBrokerRepo, 'runsOnAccount'>
  brokerAccountRepo: Pick<BrokerAccountRepo, 'labelOf'>
}

export interface BrokerNotices {
  /** The line after a sync stored new rows for a run; goes to every allowed chat and is recorded with the run id. */
  fillsWaiting(w: { runId: number; ticker: string; n: number; platform: string }): Promise<void>
  /** The warning for a final order that Meritz later shows with more filled shares; goes to every allowed chat and is recorded with the order's run id (null with none). Nothing for an order that is gone. */
  lateFill(w: { orderId: number; extra: number; platform: string }): Promise<void>
  /** The routing question for an asked order, with one button per candidate run and Personal; recorded with run id null. Nothing for an order that is not asked. */
  askRoute(orderId: number): Promise<void>
}

/** `Main US · Meritz · ****7801`. */
export const accountLabel = (a: { nickname: string; platform: string; accountLast4: string }, lang: Lang): string =>
  `${a.nickname} · ${platformName(a.platform, lang)} · ****${a.accountLast4}`

export function makeBrokerNotices(deps: { repos: NoticeRepos; allowedChatIds: string[]; send: BroadcastDeps['send']; lang: LangSource }): BrokerNotices {
  const { repos } = deps
  const out: BroadcastDeps = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }

  return {
    async fillsWaiting(w) {
      await broadcastNotice(out, w.runId, renderFillsWaiting(w, langOf(deps.lang)), { kind: 'broker-fills-waiting' })
    },
    async lateFill(w) {
      const order = await repos.brokerOrderRepo.get(w.orderId)
      if (order === null) return
      const text = renderLateFill({ orderNo: order.brokerOrderNo ?? String(order.id), ticker: order.ticker, platform: w.platform, extra: w.extra, date: order.tradeDate }, langOf(deps.lang))
      await broadcastNotice(out, order.runId, text, { kind: 'broker-late-fill', extra: { orderId: order.id } })
    },
    async askRoute(orderId) {
      const order = await repos.brokerOrderRepo.get(orderId)
      if (order === null || order.route !== 'asked') return
      const lang = langOf(deps.lang)
      const account = await repos.brokerAccountRepo.labelOf(order.accountId)
      const runs = await candidatesFor(repos, order.accountId, order.ticker, order.tradeDate)
      const avg = avgPriceOf(await repos.brokerFillRepo.forOrder(orderId))
      const text = renderRouteQuestion({
        account: account ? accountLabel(account, lang) : `#${order.accountId}`, orderNo: order.brokerOrderNo ?? String(order.id), side: order.side,
        shares: order.filledShares, ticker: order.ticker, price: `$${formatUsd(avg)}`,
      }, lang)
      const reply_markup = buildBrokerRouteKeyboard(order.id, runs.map((r) => ({ id: r.runId, name: r.name })), lang)
      await broadcastNotice(out, null, { record: text, send: [text], extra: { reply_markup } }, { kind: 'broker-ask', extra: { orderId } })
    },
  }
}
