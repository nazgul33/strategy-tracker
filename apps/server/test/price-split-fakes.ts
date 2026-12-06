import type { ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import type {
  NewPendingSplit, NewPriceSplit, PendingSplitRow, PriceSplitPendingRepo, PriceSplitRepo, PriceSplitRow, Ratio, SplitWrite,
} from '../src/domain/repo-types'
import type { IbClosing, IbOwnerAnswer, IbRefPriceRow, NewIbCorrection } from '../src/domain/ib/repo-types'
import { sameRatio } from '../src/domain/split-calendar'
import { amendmentRatio } from '../src/db/repos-price-splits'
import { normTicker, type BarRow } from '../src/db/repos-bars'
import { FAKE_CREATED_AT } from './booking-fakes'

/** What the owner answers of `priceSplitRepo` write into the IB fake's corrections, which is the other half of their one transaction. */
export interface IbAnswerHooks {
  insert(entry: NewIbCorrection): number
  deleteById(runId: number, id: number): void
  move(ids: readonly number[], day: ISODate): void
  /** A restore function for the corrections as they are now (the fake's rollback). */
  snapshot(): () => void
}

/** A stored daily row; the fakes that keep closes only leave open, high and low out. */
export interface FakeHistoryRow { ticker: string; tradeDate: string; close: bigint; open?: bigint; high?: bigint; low?: bigint }

interface Planned { member: NewPriceSplit; outcome: SplitWrite['outcome']; by: Ratio; amendedFrom: Ratio | null; existing: PriceSplitRow | undefined }

/**
 * In-memory priceSplitRepo and priceSplitPendingRepo over the stores they are handed: `record` and `recordGroup` write the stored prices and
 * the IB reference prices, as the real ones do (`recordGroup` also puts the stored daily prices dated from its `historyFrom` up to a split into its terms).
 * With `candles` (the price bar fake), they also adjust the stored candles before a provider's split, for the outcomes written.
 * With `ibAnswers` (the IB fake's), `recordOwner` with an answer and `mergeOwner` also write the run's corrections, all or nothing.
 * A write works out every member before it changes anything, so a member that cannot be written leaves the stores as they were, as a rollback does.
 */
export function makePriceSplitFake(
  priceHistory: FakeHistoryRow[], refs: IbRefPriceRow[],
  candles?: { adjustBefore(split: { ticker: string; effectiveOn: string; numerator: number; denominator: number }): void },
  ibClosing?: (runId: number, closing: IbClosing) => void,
  ibAnswers?: IbAnswerHooks,
) {
  const answerHooks = (): IbAnswerHooks => {
    if (ibAnswers === undefined) throw new Error('this price split fake was built without IB answer hooks (the fifth argument of makePriceSplitFake)')
    return ibAnswers
  }
  const closer = (): ((runId: number, closing: IbClosing) => void) => {
    if (ibClosing === undefined) throw new Error('this price split fake was built without a closing writer (the fourth argument of makePriceSplitFake)')
    return ibClosing
  }
  const priceSplits: PriceSplitRow[] = []
  const pendingSplits: PendingSplitRow[] = []
  const find = (ticker: string, effectiveOn: string) => priceSplits.find((r) => r.ticker === normTicker(ticker) && r.effectiveOn === effectiveOn)
  const stored = (split: NewPriceSplit, source: PriceSplitRow['source']): PriceSplitRow => ({
    ticker: normTicker(split.ticker), effectiveOn: split.effectiveOn, numerator: split.numerator, denominator: split.denominator, source, recordedAt: FAKE_CREATED_AT,
  })

  // price * denominator / numerator, half up, for the open, high, low and close that are there; the rows matched are the answer
  function adjustHistoryBefore(ticker: string, effectiveOn: string, by: Ratio, from: string): number {
    const n = BigInt(by.numerator)
    const d = BigInt(by.denominator)
    let rows = 0
    for (const r of priceHistory) {
      if (r.ticker !== ticker || r.tradeDate >= effectiveOn || r.tradeDate < from) continue
      for (const key of ['open', 'high', 'low', 'close'] as const) if (r[key] !== undefined) r[key] = roundDiv(r[key] * d, n)
      rows++
    }
    return rows
  }

  function plan(ticker: string, member: NewPriceSplit, mode: { historyFrom: string | null; amend: boolean }): Planned {
    const existing = find(ticker, member.effectiveOn)
    if (existing?.source === 'provider' && (!mode.amend || sameRatio(existing, member, 0))) {
      return { member, outcome: 'exists', by: member, amendedFrom: null, existing }
    }
    const amended = existing?.source === 'provider'
    const by = amended ? amendmentRatio(existing!, member) : { numerator: member.numerator, denominator: member.denominator }
    if (![by.numerator, by.denominator].every((v) => Number.isSafeInteger(v) && v > 0)) throw new Error('split ratio must be two positive whole numbers')
    const outcome = amended ? 'amended' : existing ? 'replaced-owner' : 'recorded'
    return { member, outcome, by, amendedFrom: amended ? { numerator: existing!.numerator, denominator: existing!.denominator } : null, existing }
  }

  function write(
    rawTicker: string, splits: readonly NewPriceSplit[], bars: BarRow[], refList: readonly { tradeDate: string; price: bigint }[],
    mode: { historyFrom: string | null; amend: boolean },
  ): SplitWrite[] {
    const ticker = normTicker(rawTicker)
    const members = [...splits].sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
    const planned = members.map((m) => plan(ticker, m, mode))
    const out: SplitWrite[] = []
    for (const p of planned) {
      const { member, outcome, by, amendedFrom, existing } = p
      if (outcome === 'exists') { out.push({ effectiveOn: member.effectiveOn, outcome, amendedFrom, adjusted: 0 }); continue }
      if (outcome === 'amended') Object.assign(existing!, { numerator: member.numerator, denominator: member.denominator })
      else if (outcome === 'replaced-owner') Object.assign(existing!, { numerator: member.numerator, denominator: member.denominator, source: 'provider', keptApart: false })
      else priceSplits.push(stored({ ...member, ticker }, 'provider'))
      const adjusted = mode.historyFrom !== null ? adjustHistoryBefore(ticker, member.effectiveOn, by, mode.historyFrom) : 0
      candles?.adjustBefore({ ticker, effectiveOn: member.effectiveOn, ...by })
      out.push({ effectiveOn: member.effectiveOn, outcome, amendedFrom, adjusted })
    }
    const written = out.filter((w) => w.outcome !== 'exists')
    if (written.length > 0) {
      for (const b of bars) {
        const row = { ...b, ticker: normTicker(b.ticker) }
        const hit = priceHistory.find((x) => x.ticker === row.ticker && x.tradeDate === row.tradeDate)
        if (hit) Object.assign(hit, row)
        else priceHistory.push(row)
      }
      for (const ref of refList.filter((r) => written.some((w) => w.effectiveOn === r.tradeDate))) {
        const hit = refs.find((x) => x.ticker === ticker && x.tradeDate === ref.tradeDate && x.source === 'last-close')
        if (hit) hit.price = ref.price
      }
    }
    for (let i = pendingSplits.length - 1; i >= 0; i--) {
      if (pendingSplits[i]!.ticker === ticker && members.some((m) => m.effectiveOn === pendingSplits[i]!.effectiveOn)) pendingSplits.splice(i, 1)
    }
    return out
  }

  const priceSplitRepo = {
    async listForTicker(ticker: string) {
      return priceSplits.filter((r) => r.ticker === normTicker(ticker)).sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : 1)).map((r) => ({ ...r }))
    },
    async record(split: NewPriceSplit, bars: BarRow[], lastCloseRef: { tradeDate: string; price: bigint } | null) {
      const [outcome] = write(split.ticker, [split], bars, lastCloseRef ? [lastCloseRef] : [], { historyFrom: null, amend: false })
      return outcome!.outcome as 'recorded' | 'replaced-owner' | 'exists'
    },
    async recordGroup(ticker: string, splits: readonly NewPriceSplit[], bars: BarRow[], refList: readonly { tradeDate: string; price: bigint }[], historyFrom: string) {
      return write(ticker, splits, bars, refList, { historyFrom, amend: true })
    },
    async recordOwner(split: NewPriceSplit, answer?: IbOwnerAnswer) {
      if (find(split.ticker, split.effectiveOn)) return { recorded: false, correctionId: null }
      const hooks = answer === undefined ? null : answerHooks()
      if (answer?.closing !== undefined) closer()
      const row = stored(split, 'owner')
      priceSplits.push(row)
      if (answer === undefined || hooks === null) return { recorded: true, correctionId: null }
      // One transaction: when a step throws, the owner's row and the corrections are back as they were.
      const restore = hooks.snapshot()
      try {
        if (answer.replaceId !== null) hooks.deleteById(answer.entry.runId, answer.replaceId)
        const correctionId = hooks.insert(answer.entry)
        if (answer.closing !== undefined) closer()(answer.entry.runId, answer.closing)
        return { recorded: true, correctionId }
      } catch (e) {
        priceSplits.splice(priceSplits.indexOf(row), 1)
        restore()
        throw e
      }
    },
    async mergeOwner(ticker: string, ownerOn: string, providerOn: string, moves: readonly number[], close?: { runId: number; closing: IbClosing }) {
      const row = find(ticker, ownerOn)
      if (row?.source !== 'owner') return false
      const hooks = answerHooks()
      if (close !== undefined) closer()
      const restore = hooks.snapshot()
      const at = priceSplits.indexOf(row)
      priceSplits.splice(at, 1)
      try {
        hooks.move(moves, providerOn)
        if (close !== undefined) closer()(close.runId, close.closing)
        return true
      } catch (e) {
        priceSplits.splice(at, 0, row)
        restore()
        throw e
      }
    },
    async keepApart(ticker: string, ownerOn: string) {
      const row = find(ticker, ownerOn)
      if (row?.source !== 'owner') return false
      row.keptApart = true
      return true
    },
    async removeOwner(ticker: string, effectiveOn: string, close?: { runId: number; closing: IbClosing }) {
      const row = find(ticker, effectiveOn)
      if (row?.source !== 'owner') return false
      const closeIn = close === undefined ? null : closer()
      const at = priceSplits.indexOf(row)
      priceSplits.splice(at, 1)
      if (close !== undefined && closeIn !== null) {
        // One transaction: when the closing cannot be written the row is back, as a rollback leaves it.
        try {
          closeIn(close.runId, close.closing)
        } catch (e) {
          priceSplits.splice(at, 0, row)
          throw e
        }
      }
      return true
    },
  } satisfies PriceSplitRepo

  const pendingAt = (ticker: string, day: string) => pendingSplits.find((r) => r.ticker === normTicker(ticker) && r.effectiveOn === day)
  const priceSplitPendingRepo = {
    async list(ticker: string) {
      return pendingSplits.filter((r) => r.ticker === normTicker(ticker)).sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : 1)).map((r) => ({ ...r }))
    },
    async tickers() { return [...new Set(pendingSplits.map((r) => r.ticker))].sort() },
    async put(rows: readonly NewPendingSplit[]) {
      for (const r of rows) {
        const hit = pendingAt(r.ticker, r.effectiveOn)
        if (hit) Object.assign(hit, { numerator: r.numerator, denominator: r.denominator, lastTriedAtMs: Date.now() })
        else pendingSplits.push({ ...r, ticker: normTicker(r.ticker), firstSeenAtMs: Date.now(), lastTriedAtMs: Date.now() })
      }
    },
    async tried(ticker: string, days: readonly string[]) {
      for (const day of days) { const hit = pendingAt(ticker, day); if (hit) hit.lastTriedAtMs = Date.now() }
    },
    async remove(ticker: string, days: readonly string[]) {
      for (const day of days) { const at = pendingSplits.findIndex((r) => r.ticker === normTicker(ticker) && r.effectiveOn === day); if (at >= 0) pendingSplits.splice(at, 1) }
    },
  } satisfies PriceSplitPendingRepo
  return { priceSplits, priceSplitRepo, priceSplitPendingRepo, pendingSplits }
}
