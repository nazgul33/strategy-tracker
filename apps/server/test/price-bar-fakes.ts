import { roundDiv } from '@st/core/money'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import { skippedSplitLine } from '../src/db/price-bar-adjust'
import { normTicker } from '../src/db/repos-bars'
import type { CollectOutcome } from '../src/market/price-bars'
import type { BarSource, DayBar, HoldEvidence, PriceBarRepo, PriceBarStatusRow, PriceSplitRow, SimBar } from '../src/domain/repo-types'
import { makePriceSplitFake } from './price-split-fakes'

export interface FakeBarRow extends IntradayBar { ticker: string; barSize: BarSize }

const providerKey = (splits: readonly PriceSplitRow[], ticker: string): string =>
  splits.filter((r) => r.ticker === ticker && r.source === 'provider').sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : 1))
    .map((r) => `${r.effectiveOn}:${r.numerator}/${r.denominator}`).join(',')

/**
 * In-memory priceBarRepo that behaves as the real one: a bar of today is written over, an earlier day's only where it is missing,
 * and `store` answers 'splits-changed' with nothing written when the ticker's provider splits are not the expected ones.
 * `splits` reads the split rows of the fake split repository; `adjustBefore` is what its `record` calls for a provider's split.
 */
export function makePriceBarFake(splits: () => readonly PriceSplitRow[], now: () => number = Date.now) {
  const rows: FakeBarRow[] = []
  // the marks are the times (epoch milliseconds, by `now`) the backfills were stamped; a test may set one to age it
  const tickerRows = new Map<string, { source: BarSource; backfilled30mAt: number | null; backfilled1hAt: number | null; heldAt: number | null; evidence: HoldEvidence | null; heldThrough: string | null; restartedOn: string | null; askedAt: number | null; simUsedOn: string | null; usedOn: string | null; removalToldOn: string | null; createdAt: number; lastOutcome?: CollectOutcome | null; lastOutcomeAt?: number | null; failStreak?: number; releasedAt?: number | null }>()
  const of = (ticker: string, size: BarSize) => rows.filter((r) => r.ticker === normTicker(ticker) && r.barSize === size)

  const priceBarRepo = {
    async store(ticker, size, bars, today, expectSplits) {
      const t = normTicker(ticker)
      if (providerKey(splits(), t) !== expectSplits) return 'splits-changed'
      for (const b of bars) {
        const at = rows.findIndex((r) => r.ticker === t && r.barSize === size && r.startAt === b.startAt)
        if (at < 0) rows.push({ ...b, ticker: t, barSize: size })
        else if (b.tradeDate === today) rows[at] = { ...b, ticker: t, barSize: size }
      }
      return 'stored'
    },
    async providerSplitsKey(ticker) { return providerKey(splits(), normTicker(ticker)) },
    async closesOn(ticker, size, startAts) {
      return new Map(of(ticker, size).filter((r) => startAts.includes(r.startAt)).sort((a, b) => a.startAt - b.startAt).map((r) => [r.startAt, r.close]))
    },
    async newestStart(ticker, size) {
      const starts = of(ticker, size).map((r) => r.startAt)
      return starts.length ? Math.max(...starts) : null
    },
    async barsOn(ticker, tradeDates) {
      return of(ticker, '30m').filter((r) => tradeDates.includes(r.tradeDate)).sort((a, b) => a.startAt - b.startAt)
        .map((r): DayBar => ({ startAt: r.startAt, tradeDate: r.tradeDate, session: r.session, high: r.high, close: r.close }))
    },
    async simBars(ticker, from, to) {
      const t = normTicker(ticker)
      return rows.filter((r) => r.ticker === t && r.tradeDate >= from && r.tradeDate <= to)
        .sort((a, b) => a.startAt - b.startAt || (a.barSize < b.barSize ? 1 : a.barSize > b.barSize ? -1 : 0))
        .map((r): SimBar => ({ size: r.barSize, startAt: r.startAt, tradeDate: r.tradeDate, session: r.session, open: r.open, high: r.high, close: r.close }))
    },
    async restart(ticker, today) {
      const t = normTicker(ticker)
      const had = tickerRows.get(t)
      if (!had) return 'not-found'
      if (had.heldAt === null) return 'not-held'
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.ticker === t) rows.splice(i, 1)
      Object.assign(had, { heldAt: null, evidence: null, heldThrough: null, askedAt: null, releasedAt: null, backfilled30mAt: null, backfilled1hAt: null, restartedOn: today })
      return 'restarted'
    },
    async remove(ticker, expect?: Parameters<PriceBarRepo['remove']>[1]) {
      const t = normTicker(ticker)
      const had = tickerRows.get(t)
      if (!had) return false
      if (expect && (had.simUsedOn !== expect.simUsedOn || had.usedOn !== expect.usedOn || had.removalToldOn !== expect.removalToldOn)) return false
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.ticker === t) rows.splice(i, 1)
      tickerRows.delete(t)
      return true
    },
    async status(only?: string): Promise<PriceBarStatusRow[]> {
      return [...tickerRows].filter(([ticker]) => only === undefined || ticker === normTicker(only)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([ticker, t]) => {
        const thirty = of(ticker, '30m')
        const starts = thirty.map((r) => r.startAt)
        return {
          ticker, source: t.source, count30m: thirty.length, count1h: of(ticker, '1h').length,
          oldest30m: starts.length ? Math.min(...starts) : null, newest30m: starts.length ? Math.max(...starts) : null,
          newestTradeDate30m: thirty.length ? thirty.map((r) => r.tradeDate).sort().at(-1)! : null,
          backfilled30m: t.backfilled30mAt !== null, backfilled30mAt: t.backfilled30mAt, backfilled1h: t.backfilled1hAt !== null, held: t.heldAt !== null,
          simUsedOn: t.simUsedOn, usedOn: t.usedOn, removalToldOn: t.removalToldOn,
          hold: t.heldAt === null ? null : { at: t.heldAt, compared: t.evidence?.compared ?? null, differed: t.evidence?.differed ?? null, factorPpm: t.evidence?.factorPpm ?? null, through: t.heldThrough },
          askedAt: t.askedAt, restartedOn: t.restartedOn, createdAt: t.createdAt,
          lastOutcome: t.lastOutcome ?? undefined, lastOutcomeAt: t.lastOutcomeAt ?? null, failStreak: t.failStreak ?? 0, releasedAt: t.releasedAt ?? null,
        }
      })
    },
    tickers: {
      async ensure(ticker, source) {
        const t = normTicker(ticker)
        const had = tickerRows.get(t)
        tickerRows.set(t, { backfilled30mAt: null, backfilled1hAt: null, heldAt: null, evidence: null, heldThrough: null, restartedOn: null, askedAt: null, simUsedOn: null, usedOn: null, removalToldOn: null, createdAt: now(), ...had, source })
      },
      async useForSim(ticker, today) {
        const t = normTicker(ticker)
        const had = tickerRows.get(t)
        if (!had) {
          tickerRows.set(t, { source: 'sim', backfilled30mAt: null, backfilled1hAt: null, heldAt: null, evidence: null, heldThrough: null, restartedOn: null, askedAt: null, simUsedOn: today, usedOn: null, removalToldOn: null, createdAt: now() })
          return 'made'
        }
        Object.assign(had, { simUsedOn: today, removalToldOn: null })
        return 'existed'
      },
      async dropIfEmpty(ticker) {
        const t = normTicker(ticker)
        if (!tickerRows.has(t) || rows.some((r) => r.ticker === t)) return false
        tickerRows.delete(t)
        return true
      },
      async simTickers(from) {
        return [...tickerRows].filter(([, r]) => r.simUsedOn !== null && r.simUsedOn >= from).map(([t]) => t).sort()
      },
      async setUse(ticker, use) {
        const had = tickerRows.get(normTicker(ticker))
        if (!had) return
        if (use.usedOn !== undefined) had.usedOn = use.usedOn
        if (use.removalToldOn !== undefined) had.removalToldOn = use.removalToldOn
      },
      async markBackfilled(ticker, size) {
        const had = tickerRows.get(normTicker(ticker))
        if (!had) return false
        had[size === '30m' ? 'backfilled30mAt' : 'backfilled1hAt'] = now()
        return true
      },
      async unmark(ticker, size) {
        const had = tickerRows.get(normTicker(ticker))
        if (had) had[size === '30m' ? 'backfilled30mAt' : 'backfilled1hAt'] = null
      },
      async get(ticker) {
        const had = tickerRows.get(normTicker(ticker))
        return had ? { backfilled30m: had.backfilled30mAt !== null, backfilled1h: had.backfilled1hAt !== null, backfilled30mAt: had.backfilled30mAt, held: had.heldAt !== null, heldThrough: had.heldThrough, askedAt: had.askedAt, restartedOn: had.restartedOn } : null
      },
      async markAsked(ticker) {
        const had = tickerRows.get(normTicker(ticker))
        if (had) had.askedAt = now()
      },
      async hold(ticker: string, evidence?: HoldEvidence) {
        const t = normTicker(ticker)
        const had = tickerRows.get(t)
        if (!had) tickerRows.set(t, { source: 'run', backfilled30mAt: null, backfilled1hAt: null, heldAt: now(), evidence: evidence ?? null, heldThrough: evidence?.through ?? null, restartedOn: null, askedAt: null, simUsedOn: null, usedOn: null, removalToldOn: null, createdAt: now() })
        else {
          if (had.heldAt === null) { had.heldAt = now(); had.askedAt = null }
          had.releasedAt = null
          if (evidence) {
            had.evidence = evidence
            // the later of the two days; a null day leaves the stored one
            if (evidence.through !== null && (had.heldThrough === null || evidence.through > had.heldThrough)) had.heldThrough = evidence.through
          }
        }
      },
      async release(ticker) {
        const had = tickerRows.get(normTicker(ticker))
        if (had) { had.heldAt = null; had.evidence = null; had.heldThrough = null; had.askedAt = null; had.releasedAt = now() }
      },
      async recordOutcome(ticker, outcome) {
        const had = tickerRows.get(normTicker(ticker))
        if (!had) return
        had.lastOutcome = outcome
        had.lastOutcomeAt = now()
        had.failStreak = outcome === 'failed' || outcome === 'no-data' ? (had.failStreak ?? 0) + 1 : 0
      },
      async withSource(source) {
        return [...tickerRows].filter(([, r]) => r.source === source).map(([t]) => t).sort()
      },
      async clearReleased(ticker, releasedAt) {
        const had = tickerRows.get(normTicker(ticker))
        if (had && had.releasedAt === releasedAt) had.releasedAt = null
      },
    },
  } satisfies PriceBarRepo

  // price * denominator / numerator, half up; volume * numerator / denominator, down (bigint division truncates)
  // nothing for a ticker that was started again on or after the split's day (see `adjustBarsBefore`)
  const adjustBefore = (split: { ticker: string; effectiveOn: string; numerator: number; denominator: number }): void => {
    const restartedOn = tickerRows.get(normTicker(split.ticker))?.restartedOn ?? null
    if (restartedOn !== null && restartedOn >= split.effectiveOn) {
      console.warn(skippedSplitLine(normTicker(split.ticker), split.effectiveOn, restartedOn))
      return
    }
    const n = BigInt(split.numerator)
    const d = BigInt(split.denominator)
    for (const r of rows) {
      if (r.ticker !== normTicker(split.ticker) || r.tradeDate >= split.effectiveOn) continue
      r.open = roundDiv(r.open * d, n)
      r.high = roundDiv(r.high * d, n)
      r.low = roundDiv(r.low * d, n)
      r.close = roundDiv(r.close * d, n)
      r.volume = (r.volume * n) / d
    }
  }
  return { rows, priceBarRepo, adjustBefore, tickerRows }
}

/** The price split fake and the price bar fake wired together: `priceSplitRepo.record` of a provider's split adjusts the fake bars. */
export function makePriceBarFakes(now?: () => number) {
  const priceHistory: { ticker: string; tradeDate: string; close: bigint }[] = []
  const bars = makePriceBarFake(() => priceSplits, now)
  const { priceSplits, priceSplitRepo, priceSplitPendingRepo, pendingSplits } = makePriceSplitFake(priceHistory, bars)
  return { rows: bars.rows, priceBarRepo: bars.priceBarRepo, priceSplitRepo, priceSplitPendingRepo, priceSplits, pendingSplits, priceHistory, tickerRows: bars.tickerRows }
}
