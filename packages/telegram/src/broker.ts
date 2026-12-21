import { t, type Lang } from './i18n'

/** `price` is already formatted, like `$20.15`. */
export interface RouteQuestion { account: string; orderNo: string; side: 'buy' | 'sell'; shares: number; ticker: string; price: string }

export type RouteAnswer =
  | { kind: 'run'; orderNo: string; runId: number; name: string; n: number } | { kind: 'personal'; orderNo: string }
  | { kind: 'already-run'; orderNo: string; runId: number; name: string } | { kind: 'already-personal'; orderNo: string }
  | { kind: 'stale'; orderNo: string; ticker: string } | { kind: 'failed'; orderNo: string }

/** A platform's display name; an id without a catalog entry is shown as it is. */
export function platformName(platform: string, lang: Lang): string {
  return platform === 'meritz' ? t('broker-platform-meritz', lang) : platform
}

/** The line after a sync that stored new rows for a run. */
export function renderFillsWaiting(v: { runId: number; ticker: string; n: number; platform: string }, lang: Lang): string {
  return t(v.n === 1 ? 'broker-fills-waiting-one' : 'broker-fills-waiting', lang, {
    id: v.runId, ticker: v.ticker, n: v.n, platform: platformName(v.platform, lang),
  })
}

/** The warning for an order that Meritz shows filled further after the app closed it; `date` is the day the app closed it. */
export function renderLateFill(v: { orderNo: string; ticker: string; platform: string; extra: number; date: string }, lang: Lang): string {
  return t('broker-late-fill', lang, { orderNo: v.orderNo, ticker: v.ticker, platform: platformName(v.platform, lang), extra: v.extra, date: v.date })
}

/** The ask for an owner order that several runs could own. */
export function renderRouteQuestion(q: RouteQuestion, lang: Lang): string {
  return t('broker-route-question', lang, {
    account: q.account, orderNo: q.orderNo, shares: q.shares, ticker: q.ticker, price: q.price,
    side: t(q.side === 'buy' ? 'broker-side-buy' : 'broker-side-sell', lang),
  })
}

/** One row per run (`bk:f:<orderId>:<runId>`), then Personal (`bk:f:<orderId>:0`). */
export function buildBrokerRouteKeyboard(orderId: number, runs: readonly { id: number; name: string }[], lang: Lang) {
  return {
    inline_keyboard: [
      ...runs.map((r) => [{ text: t('broker-route-btn-run', lang, { id: r.id, name: r.name }), callback_data: `bk:f:${orderId}:${r.id}` }]),
      [{ text: t('broker-route-btn-personal', lang), callback_data: `bk:f:${orderId}:0` }],
    ],
  }
}

/** The reply to a routing answer. */
export function renderRouteAnswer(a: RouteAnswer, lang: Lang): string {
  switch (a.kind) {
    case 'run': return t('broker-route-to-run', lang, { orderNo: a.orderNo, id: a.runId, name: a.name, n: a.n })
    case 'personal': return t('broker-route-personal', lang, { orderNo: a.orderNo })
    case 'already-run': return t('broker-route-already-run', lang, { orderNo: a.orderNo, id: a.runId, name: a.name })
    case 'already-personal': return t('broker-route-already-personal', lang, { orderNo: a.orderNo })
    case 'stale': return t('broker-route-stale', lang, { orderNo: a.orderNo, ticker: a.ticker })
    case 'failed': return t('broker-route-failed', lang, { orderNo: a.orderNo })
  }
}
