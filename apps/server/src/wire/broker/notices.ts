import { formatUsd, type ISODate } from '@st/core'
import { buildBrokerRouteKeyboard, platformName, renderFillsWaiting, renderLateFill, renderReadNotice, renderRouteQuestion, type ReadNotice, type RunRef } from '@st/telegram/broker'
import { langOf, type Lang, type LangSource } from '@st/telegram/i18n'
import { avgPriceOf } from '../../domain/broker/run-broker-wire'
import { candidatesFor } from '../../domain/broker/routing'
import type { BrokerAccountRepo, BrokerAccountRow, BrokerFillRepo, BrokerOrderRepo, ReadFailure, RunBrokerRepo } from '../../domain/broker/repo-types'
import { etTime, todayEt } from '../../domain/ny-time'
import { broadcastNotice, type BroadcastDeps } from '../broadcast'

export interface NoticeRepos {
  notificationRepo: BroadcastDeps['notificationRepo']
  brokerOrderRepo: Pick<BrokerOrderRepo, 'get'>
  brokerFillRepo: Pick<BrokerFillRepo, 'forOrder'>
  runBrokerRepo: Pick<RunBrokerRepo, 'runsOnAccount'>
  brokerAccountRepo: Pick<BrokerAccountRepo, 'labelOf'>
}

type NamedAccount = Pick<BrokerAccountRow, 'nickname' | 'platform' | 'accountLast4'>

/** What is said of the reads of an account; `since` is the instant of the last good read, null when there was none. */
export type AccountReadNotice =
  | { kind: 'failing'; account: NamedAccount; runs: RunRef[]; failure: ReadFailure; since: number | null; still: boolean }
  | { kind: 'again'; account: NamedAccount; from: ISODate }
  | { kind: 'gap'; account: NamedAccount; runs: RunRef[]; from: ISODate; to: ISODate }
  | { kind: 'key-missing'; runs: RunRef[] }

export interface BrokerNotices {
  /**
   * A message about an account's reads, to every allowed chat, recorded with run id null. True when it counts as told: a chat got it, or with
   * none allowed it was recorded.
   */
  readNotice(n: AccountReadNotice): Promise<boolean>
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

const nyStamp = (at: number): string => `${todayEt(new Date(at))} ${etTime(new Date(at))}`

function wordsOf(n: AccountReadNotice, lang: Lang): ReadNotice {
  switch (n.kind) {
    case 'failing': return { ...n, account: accountLabel(n.account, lang), platform: n.account.platform, since: n.since === null ? null : nyStamp(n.since) }
    case 'again': return { ...n, account: accountLabel(n.account, lang) }
    case 'gap': return { ...n, account: accountLabel(n.account, lang), platform: n.account.platform }
    case 'key-missing': return n
  }
}

export function makeBrokerNotices(deps: { repos: NoticeRepos; allowedChatIds: string[]; send: BroadcastDeps['send']; lang: LangSource }): BrokerNotices {
  const { repos } = deps
  const out: BroadcastDeps = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }

  return {
    async readNotice(n) {
      const lang = langOf(deps.lang)
      const sent = await broadcastNotice(out, null, renderReadNotice(wordsOf(n, lang), lang), { kind: `broker-read-${n.kind}` })
      return (deps.allowedChatIds.length === 0 ? sent.recorded : sent.delivered) > 0
    },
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
