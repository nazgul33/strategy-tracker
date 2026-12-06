import { prevTradingDay, type ISODate } from '@st/calendar'
import { normalizeSplitRatio } from '@st/market-data'
import { normTicker } from '../db/repos-bars'
import type { IbCorrectionRepo, IbCorrectionRow, IbRunRepo } from '../domain/ib/repo-types'
import type { PriceSplitRepo } from '../domain/repo-types'
import type { RecordSplits, SplitRecorderDeps } from './splits'

export interface KnownSplitsDeps {
  repos: {
    ibRunRepo: Pick<IbRunRepo, 'list'>
    ibCorrectionRepo: Pick<IbCorrectionRepo, 'listForRun'>
    priceHistoryRepo: { oldestDate(ticker: string): Promise<string | null> }
    priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker' | 'recordOwner'>
  }
  fetchBars: SplitRecorderDeps['fetchBars']
  recordSplits: RecordSplits
  today: () => ISODate
  warn: (line: string) => void
}

// A database from before splits were recorded per ticker holds split corrections with no recorded split, and such a
// correction converts no close. This step gives each one its record: the provider's when the provider reports a split on
// that day, otherwise the owner's with the correction's ratio, which reads the closes around the correction exactly as
// they were read before. It covers runs of every status, and on a later start it finds every correction recorded and
// asks for nothing. Never throws.
export async function recordKnownSplits(deps: KnownSplitsDeps): Promise<void> {
  const { repos, warn } = deps

  /** The corrections with no recorded split on their day. */
  async function unrecorded(ticker: string, corrections: readonly IbCorrectionRow[]): Promise<IbCorrectionRow[]> {
    const days = new Set((await repos.priceSplitRepo.listForTicker(ticker)).map((s) => s.effectiveOn))
    return corrections.filter((c) => !days.has(c.effectiveOn))
  }

  /** Hands the provider's splits over the stored days to the recorder; why a split of `day` may still be unrecorded afterwards. */
  async function askProvider(ticker: string): Promise<(day: ISODate) => string> {
    const oldest = await repos.priceHistoryRepo.oldestDate(ticker)
    const lastFinished = prevTradingDay(deps.today())
    if (oldest === null || oldest > lastFinished) return () => 'no stored price to ask the provider about'
    let reported: Set<string>
    try {
      const { splits } = await deps.fetchBars(ticker, oldest, lastFinished)
      await deps.recordSplits(ticker, splits, { quiet: true })
      reported = new Set(splits.map((s) => s.date))
    } catch (e) {
      return () => `the price request failed (${String(e)})`
    }
    return (day) => (reported.has(day) ? 'the provider\'s split of that day could not be recorded' : 'the provider reports no split on that day')
  }

  async function recordForTicker(ticker: string, corrections: readonly IbCorrectionRow[]): Promise<void> {
    if ((await unrecorded(ticker, corrections)).length === 0) return
    const why = await askProvider(ticker)
    for (const c of await unrecorded(ticker, corrections)) {
      const at = `run ${c.runId} ${ticker} ${c.effectiveOn}`
      const ratio = c.ratioNum === null || c.ratioDen === null ? null : normalizeSplitRatio(c.ratioNum, c.ratioDen)
      if (ratio === null) {
        warn(`${at}: ${why(c.effectiveOn)}, and the correction's ratio ${c.ratioNum}:${c.ratioDen} cannot be recorded as a split`)
        continue
      }
      const as = `${ratio.numerator}:${ratio.denominator}`
      // False when the day got its record meanwhile: from another run's correction, or from another price request.
      const { recorded } = await repos.priceSplitRepo.recordOwner({ ticker, effectiveOn: c.effectiveOn, ...ratio })
      warn(recorded
        ? `${at}: ${why(c.effectiveOn)}; the correction's split is recorded as the owner's, ${as}`
        : `${at}: ${why(c.effectiveOn)}; a split is recorded for that day already, the correction's ${as} is not`)
    }
  }

  try {
    const byTicker = new Map<string, IbCorrectionRow[]>()
    for (const run of await repos.ibRunRepo.list()) {
      const splits = (await repos.ibCorrectionRepo.listForRun(run.id)).filter((c) => c.kind === 'split')
      if (splits.length === 0) continue
      const ticker = normTicker(run.ticker)
      byTicker.set(ticker, [...(byTicker.get(ticker) ?? []), ...splits])
    }
    for (const [ticker, corrections] of byTicker) {
      try {
        await recordForTicker(ticker, corrections)
      } catch (e) {
        warn(`${ticker}: the splits of its corrections could not be recorded: ${String(e)}`)
      }
    }
  } catch (e) {
    warn(`the split corrections of the IB runs could not be read: ${String(e)}`)
  }
}
