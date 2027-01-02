/**
 * The split recorder, a step of the candle story (e2e-split-calendar.ts calls it after its own parts and before the candle use story), on two tickers of
 * its own (SRA, SRB) over the provider's days 60 to 100, on the same fake provider and the real repositories, with a recorder of its own over the provider
 * (its daily fetch can be made to fail) whose notice is given no calendar repositories. The story's day is the provider's day 100, at 10:00; the provider's
 * clock is put back when it ends. The daily prices are stored directly on the old basis.
 *   SRA  the provider knows 2-for-1 on day 70, 3-for-1 on day 80 and 2-for-1 on day 98: a close request reporting day 98 records all three with one
 *        notice (the two older ones summed up in its last line); then a 2-for-1 on day 65 that no request reported is recorded by the daily sweep
 *        (one notice), and the provider's day 80 turning 4-for-1 is amended by the next sweep (one notice, every price on the new basis)
 *   SRB  a recent split whose refresh fails is stored as pending and holds the close; the next request, reporting nothing, records it (one notice)
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { fetchDailyBarsAndSplits } from '../packages/market-data/src/yahoo'
import { renderSplitRecorded, type SplitRecordedView } from '../packages/telegram/src/splits'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import { fetchCloseOutcome } from '../apps/server/src/pipeline/close'
import type { DayDeps } from '../apps/server/src/pipeline/day'
import { sweepSplits } from '../apps/server/src/pipeline/split-sweep'
import { inOrder } from '../apps/server/src/wire/ib-after-split'
import { cycleStartsOf } from '../apps/server/src/wire/split-cycles'
import { makeSplitNotice } from '../apps/server/src/wire/split-notice'
import { dailyClose, daysBetween, only, tradingDay, type Story } from './e2e-price-bars-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const DAY = tradingDay(100)
const FIRST = tradingDay(60)
const LAST = prevTradingDay(DAY)

type Head = Pick<SplitRecordedView, 'ticker' | 'effectiveOn' | 'numerator' | 'denominator'> & Partial<SplitRecordedView>
/** The notice of a split of a ticker no run trades, as the story's notice words it (the prices refreshed, no summary unless given). */
const notice = (head: Head): string =>
  renderSplitRecorded({ replacedOwner: false, refreshed: true, ib: [], ibAnswered: [], ibMismatch: [], held: [], answerDiffers: [], nearOwnerSplit: null, older: [], ...head }, 'en')

export async function checkSplitRecorder(s: Story): Promise<void> {
  const { c, k, repos } = s
  // The notice without its optional reads: no calendar line and no run that waits for the owner.
  const { runRepo, vrRunRepo, ibRunRepo, ibCorrectionRepo, ibCycleRepo, priceSplitRepo, notificationRepo } = repos
  const runRepos = { runRepo, vrRunRepo, ibRunRepo, ibCorrectionRepo, ibCycleRepo, priceSplitRepo, notificationRepo }
  const saved = k.provider.clock.at
  const failing = new Set<string>()
  const told: string[] = []
  const now = () => k.provider.clock.at
  const asked = (ticker: string, from: ISODate, to: ISODate) => fetchDailyBarsAndSplits(ticker, from, to, k.provider.fetch)
  const recorder = makeSplitRecorder({
    fetchBars: async (ticker, from, to) => {
      if (failing.has(ticker)) throw new Error(`the provider is down for ${ticker}`)
      return asked(ticker, from, to)
    },
    repos, today: k.deps.today, now, cycleStarts: cycleStartsOf(repos),
    onRecorded: inOrder('[splits] what follows a recorded split failed:', [
      makeSplitNotice({
        repos: runRepos, allowedChatIds: k.deps.allowedChatIds, lang: 'en', now,
        send: async (_chat, text) => { told.push(text) },
      }),
    ]),
  })
  /** What a price request does: the provider's last close with the splits its last ten days report (from `from`), through the recorder. */
  const request = (ticker: string, from: ISODate) => fetchCloseOutcome({
    ...k.deps, recordSplits: recorder,
    fetchLastClose: async () => {
      const answer = await asked(ticker, from, LAST)
      const last = answer.bars.at(-1)!
      return { date: last.date, close: last.close, high: last.high, splits: answer.splits }
    },
  }, ticker, DAY)
  const stored = async (ticker: string) => (await repos.priceHistoryRepo.listForTicker(ticker)).map((r) => [r.tradeDate, String(r.close)])
  /** Every stored close is the provider's present answer, from the first stored day through the last finished one. */
  const answer = async (ticker: string) => (await asked(ticker, FIRST, LAST)).bars.map((b) => [b.date, String(b.close)])
  const rows = async (ticker: string) => (await repos.priceSplitRepo.listForTicker(ticker)).map((r) => `${r.effectiveOn} ${r.numerator}:${r.denominator} ${r.source}`)
  const day = (n: number) => tradingDay(n)

  try {
    k.at(DAY, '10:00:00')
    for (const ticker of ['SRA', 'SRB']) await repos.priceHistoryRepo.upsertMany(daysBetween(FIRST, LAST).map((d) => ({ ticker, tradeDate: d, close: dailyClose(ticker, d) })))

    // ---- 1. SRA: three splits of the provider, one of them reported
    k.provider.splits.set('SRA', [{ date: day(70), numerator: 2, denominator: 1 }, { date: day(80), numerator: 3, denominator: 1 }, { date: day(98), numerator: 2, denominator: 1 }])
    const first = await request('SRA', day(91))
    c.ok(first.checked?.closeDate === LAST && !first.splitsPending, `a close request of ${DAY} that reports the split of ${day(98)} stores the close of ${LAST}: ${JSON.stringify(first.checked?.closeDate)}`)
    const older = [{ effectiveOn: day(70), numerator: 2, denominator: 1 }, { effectiveOn: day(80), numerator: 3, denominator: 1 }]
    c.ok(told.length === 1 && told[0] === notice({ ticker: 'SRA', effectiveOn: day(98), numerator: 2, denominator: 1, older }),
      `one notice, for ${day(98)}, with the two older splits summed up in its last line: ${JSON.stringify(told)}`)
    c.ok(same(await rows('SRA'), [`${day(70)} 2:1 provider`, `${day(80)} 3:1 provider`, `${day(98)} 2:1 provider`]) && (await repos.priceSplitPendingRepo.list('SRA')).length === 0,
      'SRA has the three splits as the provider\'s and no pending row')
    c.ok(same(await stored('SRA'), await answer('SRA')), `every stored close of SRA (${LAST} included) is the provider's answer, adjusted for all three`)

    // ---- 2. SRB: a recent split whose refresh fails is pending and holds the close, then it is recorded
    k.provider.splits.set('SRB', [{ date: day(97), numerator: 2, denominator: 1 }])
    failing.add('SRB')
    const held = await request('SRB', day(91))
    const pending = await repos.priceSplitPendingRepo.list('SRB')
    c.ok(held.checked === null && held.splitsPending, 'the refresh fails: the close counts as missing and the outcome says the split is pending')
    c.ok(pending.length === 1 && pending[0]!.effectiveOn === day(97) && pending[0]!.numerator === 2 && pending[0]!.denominator === 1 && pending[0]!.quiet === false,
      `one price_split_pending row, ${day(97)} 2:1, not quiet: ${JSON.stringify(pending)}`)
    c.ok(told.length === 1 && (await rows('SRB')).length === 0 && same(await stored('SRB'), daysBetween(FIRST, LAST).map((d) => [d, String(dailyClose('SRB', d))])), 'nothing is recorded, told or refreshed meanwhile')
    failing.delete('SRB')
    const retried = await request('SRB', day(98))
    c.ok(retried.checked?.closeDate === LAST && !retried.splitsPending, 'the next request, whose answer reports nothing, retries the row and stores the close')
    c.ok((await repos.priceSplitPendingRepo.list('SRB')).length === 0 && same(await rows('SRB'), [`${day(97)} 2:1 provider`]), 'the row is gone and the split is recorded as the provider\'s')
    c.ok(told.length === 2 && told[1] === notice({ ticker: 'SRB', effectiveOn: day(97), numerator: 2, denominator: 1 }), `one notice for it: ${JSON.stringify(told.slice(1))}`)
    c.ok(same(await stored('SRB'), await answer('SRB')), "every stored close of SRB is the provider's answer")

    // ---- 3. and 4. the daily sweep, over SRA alone: a split no request reported, then a corrected ratio
    const none = () => false
    const priceBars = k.deps.priceBars!
    const sweepDeps: DayDeps = {
      ...k.deps, recordSplits: recorder, splitSweep: { fetchBars: asked },
      repos: { ...k.deps.repos, runRepo: only(k.deps.repos.runRepo, none), vrRunRepo: only(k.deps.repos.vrRunRepo, none), ibRunRepo: only(k.deps.repos.ibRunRepo, none) },
      priceBars: { ...priceBars, ownerTickers: async () => ['SRA'], repo: Object.create(priceBars.repo, { tickers: { value: { simTickers: async () => [] } } }) },
    }
    const result = (r: unknown) => same(r, { tickers: 1, recorded: 1, pending: 0, failed: 0 })
    k.provider.splits.set('SRA', [{ date: day(65), numerator: 2, denominator: 1 }, ...k.provider.splits.get('SRA')!])
    const swept = await sweepSplits(sweepDeps)
    c.ok(result(swept), `the sweep over SRA records the split of ${day(65)} that no request reported: ${JSON.stringify(swept)}`)
    c.ok(told.length === 3 && told[2] === notice({ ticker: 'SRA', effectiveOn: day(65), numerator: 2, denominator: 1 }), `one notice for it: ${JSON.stringify(told.slice(2))}`)
    c.ok(same(await rows('SRA'), [`${day(65)} 2:1 provider`, `${day(70)} 2:1 provider`, `${day(80)} 3:1 provider`, `${day(98)} 2:1 provider`]) && same(await stored('SRA'), await answer('SRA')),
      "SRA has four splits and every stored close is the provider's answer")

    k.provider.splits.set('SRA', k.provider.splits.get('SRA')!.map((x) => (x.date === day(80) ? { ...x, numerator: 4 } : x)))
    const amended = await sweepSplits(sweepDeps)
    c.ok(result(amended), `the provider now reports ${day(80)} as 4-for-1: the next sweep amends it: ${JSON.stringify(amended)}`)
    c.ok(told.length === 4 && told[3] === notice({ ticker: 'SRA', effectiveOn: day(80), numerator: 4, denominator: 1, amendedFrom: { numerator: 3, denominator: 1 } }),
      `one notice, the corrected ratio: ${JSON.stringify(told.slice(3))}`)
    c.ok(same(await rows('SRA'), [`${day(65)} 2:1 provider`, `${day(70)} 2:1 provider`, `${day(80)} 4:1 provider`, `${day(98)} 2:1 provider`]), `the row of ${day(80)} reads 4:1`)
    const before80 = (await stored('SRA')).filter(([d]) => d! < day(80))
    const now80 = (await answer('SRA')).filter(([d]) => d! < day(80))
    c.ok(before80.length === 20 && same(before80, now80) && same(await stored('SRA'), await answer('SRA')), "every stored close, the 20 before the amended day included, is the provider's new answer")
    const again = await sweepSplits(sweepDeps)
    c.ok(same(again, { tickers: 1, recorded: 0, pending: 0, failed: 0 }) && told.length === 4, 'a third sweep records and tells nothing')
  } finally {
    k.provider.clock.at = saved
  }
}
