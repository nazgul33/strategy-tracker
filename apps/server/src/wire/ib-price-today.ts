import { langOf, type Lang } from '@st/telegram/i18n'
import { normTicker } from '../db/repos-bars'
import { nyNowOf } from '../domain/ib/order-day'
import { storeReference } from '../domain/ib/reference-price'
import type { IbRepos, IbRunRow } from '../domain/ib/repo-types'
import type { IbPlanDeps } from '../domain/ib/runs'
import type { DayDeps } from '../pipeline/day'
import type { BroadcastDeps } from './broadcast'
import { noticePremarketFraction } from './ib-split-fraction'
import { holdSplitJumps } from './ib-split-jump'

/** What serving a stored price needs: the repositories, the clock (`today`, and `now` when it is injected), the chats to tell and their language. */
export interface PriceEnv {
  repos: IbPlanDeps['repos'] & Pick<IbRepos, 'ibDayNoticeRepo'>
  today: () => string
  now?: () => Date
  notify: BroadcastDeps
  lang: Lang
}

/**
 * The stored day's price is every run's on the ticker, so whoever's own insert stored it does this, with all of them in `runs`: holds the
 * runs the price shows a split on (`holdSplitJumps`) and tells a fractional move once (`noticePremarketFraction`). Answers the ids held.
 */
export async function serveStoredPrice(env: PriceEnv, ticker: string, runs: readonly IbRunRow[]): Promise<number[]> {
  const held = await holdSplitJumps(env, ticker, runs)
  await noticePremarketFraction(env, ticker, runs, nyNowOf(env).today)
  return held
}

/**
 * The pass's step: for each distinct ticker (`normTicker`) of the active runs of `open` (the runs the pass is about to serve) that is not
 * in `pending` (normalized tickers), one after the other, stores the reference price for New York's today (the price of today, else the
 * day's newest finished candle) and, only when this call's own insert stored it, serves every run of `listed` on the ticker with it
 * (`serveStoredPrice`): a run already served is held by the price too. Never throws; a ticker that goes wrong is logged and the others go on.
 */
export async function storePassPrices(deps: DayDeps, open: readonly IbRunRow[], listed: readonly IbRunRow[], pending: ReadonlySet<string>): Promise<void> {
  for (const ticker of new Set(open.filter((r) => r.status === 'active').map((r) => normTicker(r.ticker)))) {
    if (pending.has(ticker)) continue
    try {
      const { today, at } = nyNowOf(deps)
      const stored = await storeReference({ repos: deps.repos, fetchPriceOfToday: deps.fetchPriceOfToday, at }, ticker, today)
      if (!stored?.storedNow) continue
      const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo }
      await serveStoredPrice({ repos: deps.repos, today: deps.today, now: deps.now, notify, lang: langOf(deps.digestLang) }, ticker, listed)
    } catch (e) {
      console.error('[ib-reference] ticker failed:', ticker, String(e))
    }
  }
}
