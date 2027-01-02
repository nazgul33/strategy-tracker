import { prevTradingDay, type ISODate } from '@st/calendar'
import { ibBooks, splitBand, splitFraction } from '@st/strategies/infinite-buying'
import { renderIbSplitFraction } from '@st/telegram/splits'
import { langOf, type Lang } from '@st/telegram/i18n'
import { isOpen, near } from '../domain/split-calendar'
import { closeOn } from '../domain/ib/split-check'
import { isLive } from '../domain/ib/split-others'
import { nyNowOf } from '../domain/ib/order-day'
import type { IbRepos, IbRunRow } from '../domain/ib/repo-types'
import { readLocked, type IbPlanDeps } from '../domain/ib/runs'
import { sliceOf } from '../domain/ib/slice'
import { withRunLock } from '../domain/run-lock'
import { normTicker } from '../domain/ticker'
import type { DayDeps } from '../pipeline/day'
import { broadcastNotice, type BroadcastDeps } from './broadcast'

const KIND = 'split-fraction' as const

/** What serving a stored price needs: the repositories, the clock (`today`, and `now` when it is injected), the chats to tell and their language. */
export interface PriceEnv {
  repos: IbPlanDeps['repos'] & Pick<IbRepos, 'ibDayNoticeRepo'>
  today: () => string
  now?: () => Date
  notify: BroadcastDeps
  lang: Lang
}

/** Two prices of one ticker that moved like a fractional split: the earlier price's day, the day the split would take effect, and both prices. */
export interface IbFractionMove { before: bigint; after: bigint; from: ISODate; day: ISODate }

const liveOn = (r: IbRunRow, ticker: string): boolean => isLive(r) && normTicker(r.ticker) === ticker

/**
 * Tells the owner once that prices moved like a 3-for-2, 2-for-3, 5-for-4, 4-for-5, 5-for-2 or 2-for-5 split the provider does not report
 * (decision 6): a notice only, no hold and no change to any order. The ratio is read only when `splitBand` finds none (a whole-number move
 * is the split check's). Suppressed by a recorded split of the ticker, of either source, dated after `from` up to `day`, and by an open
 * calendar entry `near` `day`. It names the active and paused runs of `runs` on the ticker that have no non-cash correction dated on or
 * after `day`, whose books (`sliceOf` of the latest cycle) hold shares on the morning of `day` and that have no `split-fraction` mark for
 * `day`; with none named nothing is sent. One message (kind `ib-split-fraction`); a mark per named run is written only when the broadcast
 * recorded a copy, so that the next comparison of the same split says nothing and a message that reached nobody is tried again.
 * True when sent. Never throws.
 */
export async function tellSplitFraction(env: PriceEnv, ticker: string, runs: readonly IbRunRow[], move: IbFractionMove): Promise<boolean> {
  try {
    const symbol = normTicker(ticker)
    const ratio = splitBand(move.before, move.after) === null ? splitFraction(move.before, move.after) : null
    if (ratio === null || (await explained(env, symbol, move))) return false
    const named = await namedRuns(env, symbol, runs, move.day)
    if (named.length === 0) return false
    const text = renderIbSplitFraction({
      ticker: symbol, num: ratio.ratioNum, den: ratio.ratioDen, date: move.day, before: move.before, after: move.after,
      runs: named.map((r) => ({ id: r.id, name: r.name })),
    }, env.lang)
    // One notice for the ticker and the runs it names: filed as a system notice, as the split announcements are.
    const { recorded } = await broadcastNotice(env.notify, null, text, {
      kind: 'ib-split-fraction', label: '[ib-split-fraction] notice failed:', extra: { tradeDate: move.day },
    })
    if (recorded < 1) return false
    for (const run of named) {
      try {
        await withRunLock(run.id, () => env.repos.ibDayNoticeRepo.put(run.id, move.day, KIND))
      } catch (e) {
        console.error('[ib-split-fraction] mark failed:', { runId: run.id }, String(e))
      }
    }
    return true
  } catch (e) {
    console.error('[ib-split-fraction] notice failed:', ticker, String(e))
    return false
  }
}

/** A recorded split of the ticker after the earlier price's day and up to the split day, or an open calendar entry near it, explains the move. */
async function explained(env: PriceEnv, ticker: string, move: IbFractionMove): Promise<boolean> {
  const splits = await env.repos.priceSplitRepo.listForTicker(ticker)
  if (splits.some((s) => s.effectiveOn > move.from && s.effectiveOn <= move.day)) return true
  return (await env.repos.splitCalendarRepo.listForTicker(ticker)).some((e) => isOpen(e) && near(e.effectiveOn, move.day))
}

/** The runs the notice names, each judged under its own lock; a run that cannot be read is logged and left out. */
async function namedRuns(env: PriceEnv, ticker: string, runs: readonly IbRunRow[], day: ISODate): Promise<IbRunRow[]> {
  const named: IbRunRow[] = []
  const now = nyNowOf(env)
  for (const listed of new Map(runs.filter((r) => liveOn(r, ticker)).map((r) => [r.id, r])).values()) {
    try {
      const fresh = await withRunLock(listed.id, async () => {
        const run = await env.repos.ibRunRepo.get(listed.id)
        if (!run || !liveOn(run, ticker) || (await env.repos.ibDayNoticeRepo.has(run.id, day, KIND))) return null
        const { parts, cycle } = await readLocked(run, { repos: env.repos, now })
        if (parts.corrections.some((c) => c.kind !== 'cash' && c.effectiveOn >= day)) return null
        const slice = sliceOf(parts, cycle)
        return ibBooks(slice.cycle, slice.fills, slice.corrections, day).shares > 0 ? run : null
      })
      if (fresh !== null) named.push(fresh)
    } catch (e) {
      console.error('[ib-split-fraction] run failed:', { runId: listed.id }, String(e))
    }
  }
  return named
}

const noticeEnv = (deps: DayDeps): PriceEnv => ({
  repos: deps.repos, today: deps.today, now: deps.now, lang: langOf(deps.digestLang),
  notify: { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: deps.repos.notificationRepo },
})

/**
 * The pass's step, after `askForSplits`: for each distinct ticker (`normTicker`) of the active and paused runs of `runs`, the stored closes of
 * the two trading days before `today` against each other (the split day is the later one), told by `tellSplitFraction`. A ticker with either
 * close missing, or in `pending` (a reported split that could not be recorded: its stored closes are on the old basis), is left alone.
 * Never throws.
 */
export async function noticeSplitFractions(deps: DayDeps, runs: readonly IbRunRow[], today: ISODate, pending: ReadonlySet<string>): Promise<void> {
  const prev = prevTradingDay(today)
  const prev2 = prevTradingDay(prev)
  const skipped = new Set([...pending].map(normTicker))
  for (const ticker of new Set(runs.filter((r) => r.status === 'active' || r.status === 'paused').map((r) => normTicker(r.ticker)))) {
    if (skipped.has(ticker)) continue
    // One read per ticker: a language saved while the pass runs applies to the tickers after it.
    const env = noticeEnv(deps)
    try {
      const closes = await deps.repos.priceHistoryRepo.listForTicker(ticker)
      const before = closeOn(closes, prev2)
      const after = closeOn(closes, prev)
      if (before !== null && after !== null) await tellSplitFraction(env, ticker, runs, { before, after, from: prev2, day: prev })
    } catch (e) {
      console.error('[ib-split-fraction] ticker failed:', ticker, String(e))
    }
  }
}

/**
 * After a store of the day's reference (`storedNow`): the stored close of the trading day before `today` against the stored
 * reference, told as a split of `today` when `splitBand` finds nothing (a jump in a band pauses the run: `jumpOn`). Never throws.
 */
export async function noticePremarketFraction(env: PriceEnv, ticker: string, runs: readonly IbRunRow[], today: ISODate): Promise<void> {
  try {
    const symbol = normTicker(ticker)
    const prev = prevTradingDay(today)
    const [ref, closes] = await Promise.all([env.repos.ibRefPriceRepo.get(symbol, today), env.repos.priceHistoryRepo.listForTicker(symbol)])
    const before = closeOn(closes, prev)
    if (ref === null || before === null) return
    await tellSplitFraction(env, symbol, runs, { before, after: ref.price, from: prev, day: today })
  } catch (e) {
    console.error('[ib-split-fraction] pre-market comparison failed:', ticker, String(e))
  }
}
