import { prevTradingDay, type ISODate } from '@st/calendar'
import { langOf } from '@st/telegram/i18n'
import { MORNING_PASS_AT, nyNowOf } from '../domain/ib/order-day'
import { storeReference } from '../domain/reference-price'
import { pauseDepsOf, type SplitPauseDeps, type TellSplit } from '../domain/split-pause-types'
import { normTicker } from '../domain/ticker'
import { fetchCloseOutcome } from '../pipeline/close'
import { coveredTickers } from '../pipeline/close-tickers'
import type { DayDeps } from '../pipeline/day'
import { noticePremarketFraction, type PriceEnv } from './ib-split-fraction'
import { openSplitEvents } from './split-events'
import { tellSplitEvent } from './split-tell'

// One turn per ticker, so that of two callers at once the second reads what the first wrote. No daily close is fetched and nothing is sent
// inside a turn: a split recorder or a sender may come back here for the same ticker.
const turns = new Map<string, Promise<unknown>>()

function inTurn(ticker: string, step: () => Promise<void>): Promise<void> {
  const mine = (turns.get(ticker) ?? Promise.resolve()).then(step)
  const settled = mine.catch(() => {})
  turns.set(ticker, settled)
  void settled.then(() => { if (turns.get(ticker) === settled) turns.delete(ticker) })
  return mine
}

/** Stores the day's price of the ticker, from the morning pass on; true when this call's insert wrote it. */
async function storePrice(deps: SplitPauseDeps, ticker: string, today: ISODate, time: string, at: number): Promise<boolean> {
  // A price stored earlier, by a Resume, would be the day's IB reference price; the morning pass is to fetch its own.
  if (time < MORNING_PASS_AT) return false
  try {
    const stored = await storeReference({ repos: deps.repos, fetchPriceOfToday: deps.fetchPriceOfToday, at }, ticker, today)
    return stored?.storedNow === true
  } catch (e) {
    console.error('[splits] price of today could not be stored:', ticker, String(e))
    return false
  }
}

async function noticeFraction(deps: SplitPauseDeps, ticker: string, today: ISODate): Promise<void> {
  try {
    const { repos } = deps
    const notify = { allowedChatIds: deps.allowedChatIds, send: deps.send, notificationRepo: repos.notificationRepo }
    const env: PriceEnv = { repos, today: deps.today, now: deps.now, notify, lang: langOf(deps.lang) }
    await noticePremarketFraction(env, ticker, await repos.ibRunRepo.list(), today)
  } catch (e) {
    console.error('[splits] fractional move could not be looked for:', ticker, String(e))
  }
}

/**
 * Stores the price of now for the ticker, unless the day has one or it is before the morning pass (`MORNING_PASS_AT`), and stops the runs it
 * or anything recorded shows a split for; `tell` gets what `openSplitEvents` owes the owner. IB's notice of a fractional move follows when
 * this call stored the price. With a split of the ticker pending it does nothing. Never rejects; takes run locks: never call it under one.
 */
export async function testJumpNow(deps: SplitPauseDeps, ticker: string, tell: TellSplit = tellSplitEvent): Promise<void> {
  const symbol = normTicker(ticker)
  const owed: Parameters<TellSplit>[] = []
  const collect: TellSplit = async (d, run, event, what, cancelled, ratioWas) => {
    owed.push([d, run, event, what, cancelled && { ...cancelled }, ratioWas])
    // `openSplitEvents` ends a cancel's send turn once this returns; the turn is kept until the message is out.
    if (cancelled) cancelled.turn = null
  }
  let priced: ISODate | null = null
  try {
    await inTurn(symbol, async () => {
      if ((await deps.repos.priceSplitPendingRepo.list(symbol)).length > 0) return
      const { today, time, at } = nyNowOf(deps)
      if (await storePrice(deps, symbol, today, time, at)) priced = today
      await openSplitEvents(deps, symbol, collect)
    })
  } catch (e) {
    console.error('[splits] price jump test failed:', symbol, String(e))
  }
  for (const message of owed) {
    const [, run, event, , cancelled] = message
    try {
      await tell(...message)
    } catch (e) {
      console.error('[splits] split pause message failed:', { runId: run.id, effectiveOn: event.effectiveOn }, String(e))
    } finally {
      cancelled?.turn?.done()
    }
  }
  if (priced !== null) await noticeFraction(deps, symbol, priced)
}

/** The day's price and the close of the trading day before are both stored, so the provider has nothing to add. */
async function pricesStored(deps: DayDeps, ticker: string, today: ISODate): Promise<boolean> {
  if ((await deps.repos.ibRefPriceRepo.get(ticker, today)) === null) return false
  const prev = prevTradingDay(today)
  return (await deps.repos.priceHistoryRepo.listForTicker(ticker, prev)).some((c) => c.tradeDate === prev)
}

/**
 * `testJumpNow` for every ticker with an active or paused run, or for those of them given. The last close, with the splits the provider
 * reports beside it, is fetched first when it or the day's price is not stored. Never rejects; a ticker that fails is logged and the others
 * go on. It does not look at the calendar: the caller knows whether the day trades.
 */
export async function lookForJumps(deps: DayDeps, tickers?: readonly string[], tell?: TellSplit): Promise<void> {
  const live = (await coveredTickers(deps, 'price jumps')).filter((c) => c.live).map((c) => c.ticker)
  const wanted = tickers === undefined ? live : [...new Set(tickers.map(normTicker))].filter((t) => live.includes(t))
  for (const ticker of wanted) {
    try {
      const { today } = nyNowOf(deps)
      if (!(await pricesStored(deps, ticker, today))) await fetchCloseOutcome(deps, ticker, today)
      await testJumpNow(pauseDepsOf(deps), ticker, tell)
    } catch (e) {
      console.error('[splits] price jump look failed:', ticker, String(e))
    }
  }
}
