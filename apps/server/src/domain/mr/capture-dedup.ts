import { parseUsd, type ISODate } from '@st/core'
import { formatUsd } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { pendingEvidence, readOf, type EvidenceRepos } from '../pending-evidence'
import type { ReadCites } from '../vision-records-types'
import {
  fillEntryKey, incomingIdentity, pendingEntryKey, type FillIdentity, type IdentityFill, type IdentityRead,
} from './capture-identity'

/** A re-extracted fill that matches an existing booked/pending fill on everything
 * but price: the same trade with a price discrepancy — never a new row. */
interface ConflictBase {
  side: 'buy' | 'sell'
  ticker: string
  shares: number
  extractedPrice: string
  /** Canonical fee from the raw fill; null when the screenshot showed none. */
  extractedFee: string | null
  filledOn: ISODate
  /** Set when the screenshot shows more executed shares than the cited row (the same order read later):
   * the row's shares. Absent otherwise. */
  grewFrom?: number
  /** Set when the order is booked in several fills whose shares add up to less than the read: how many and their total.
   * The conflict is flagged only: no share change is proposed. Absent otherwise. */
  several?: { count: number; shares: number }
}

/** Set by recordCorrections for booked-fill conflicts; the matcher leaves null.
 * 'fill-gone': the cited booked fill vanished before a correction could be recorded.
 * 'several': the conflict is flagged `several`, so no correction exists for it. */
export type ConflictCorrection =
  | { id: number; status: 'open' | 'dismissed' }
  | { id: null; status: 'fill-gone' | 'several' }
  | null

/** Discriminated on `matchedKind`: the conflict cites either a booked fill
 * (and may carry a correction) or a still-pending row (never a correction). */
export type CaptureConflict =
  | (ConflictBase & { matchedKind: 'booked'; bookedId: number; bookedPrice: string; correction: ConflictCorrection })
  | (ConflictBase & { matchedKind: 'pending'; pendingId: number; pendingPrice: string })

/** What the dedup pass hands back to ingestMrCapture: the fills that are genuinely
 * new, plus one conflict per re-detected trade with a price discrepancy. */
export interface CaptureMatch {
  fresh: RawFill[]
  conflicts: CaptureConflict[]
}

/** What the matcher did with one extracted fill, by its place in the list it was given: a fresh trade, one dropped as already known or a conflict
 * (the n-th `conflict` outcome is the n-th entry of `conflicts`); a drop and a conflict cite the entry they were matched against. */
export type FillOutcome =
  | { kind: 'fresh' }
  | { kind: 'duplicate'; cite: ReadCites }
  | { kind: 'conflict'; cite: ReadCites }

export interface DetailedCaptureMatch extends CaptureMatch {
  outcomes: FillOutcome[]
}

// Only the dedup-relevant fields of a booked fill, declared here so this module
// stays independent of booking.ts (which imports the matcher, never the other
// way round). FillRow satisfies it structurally.
interface ExistingFill extends IdentityFill {
  id: number
  side: 'buy' | 'sell'
  ticker: string
  shares: number
  price: bigint
  filledOn: ISODate
}

// Same for a pending row: real repositories hand back bigint prices, test
// doubles may hand back strings, and canon() settles both spellings.
interface ExistingPending {
  id: number
  runId: number
  side: 'buy' | 'sell'
  ticker: string
  shares: number
  price: bigint | string
  filledOn: ISODate
  brokerFillId?: number | null
}

/** The read side the matcher needs from the repository surface: the run's
 * booked fills, all pending rows (pending rows are filtered to the run
 * inside the matcher) and the reads of those rows (their order identity). */
export interface CaptureTradeReader {
  fillRepo: { listForRun(runId: number): Promise<ExistingFill[]> }
  pendingRepo: { listPending(): Promise<ExistingPending[]> }
  captureReadRepo: EvidenceRepos['captureReadRepo']
  brokerEvidenceRepo?: EvidenceRepos['brokerEvidenceRepo']
}

// Prices arrive as bigint myriadths from the DB and as strings from extraction;
// formatUsd(parseUsd(x)) canonicalizes both spellings ("58.32" === "58.3200").
function canon(price: bigint | string): string {
  return formatUsd(typeof price === 'string' ? parseUsd(price) : price)
}

// Exact-signature dedup key.
function dedupKey(side: string, ticker: string, shares: number, price: bigint | string, filledOn: string): string {
  return `${side}|${ticker}|${shares}|${canon(price)}|${filledOn}`
}

// Same trade ignoring price: a price typo in a manual fill must not fork a
// second row — the discrepancy is reported as a conflict instead.
function looseKey(side: string, ticker: string, shares: number, filledOn: string): string {
  return `${side}|${ticker}|${shares}|${filledOn}`
}

/** One booked fill or waiting row the matcher can consume once.
 * `idKey` is its order identity (capture-identity.ts), null when unidentified. */
interface Entry {
  kind: 'fill' | 'pending'; id: number; shares: number; price: string; day: ISODate
  exact: string; loose: string; idKey: string | null; used: boolean
}

// An identified fill against an entry of the same identity: the same order.
// Raw type text meets a waiting row's, classified meets a booked fill's.
const sameOrder = (id: FillIdentity | null, e: Entry): boolean =>
  id !== null && e.idKey !== null && e.idKey === (e.kind === 'pending' ? id.raw : id.classed)
// Two identified rows of different identity are two orders: the exact and loose rules never join them.
const otherOrder = (id: FillIdentity | null, e: Entry): boolean => id !== null && e.idKey !== null && !sameOrder(id, e)

const fillEntry = (b: ExistingFill): Entry => ({
  kind: 'fill', id: b.id, shares: b.shares, price: canon(b.price), day: b.filledOn,
  exact: dedupKey(b.side, b.ticker, b.shares, b.price, b.filledOn),
  loose: looseKey(b.side, b.ticker, b.shares, b.filledOn), idKey: fillEntryKey(b), used: false,
})

const pendingEntry = (p: ExistingPending, read: IdentityRead | undefined): Entry => ({
  kind: 'pending', id: p.id, shares: p.shares, price: canon(p.price), day: p.filledOn,
  exact: dedupKey(p.side, p.ticker, p.shares, p.price, p.filledOn),
  loose: looseKey(p.side, p.ticker, p.shares, p.filledOn), idKey: pendingEntryKey(p, read), used: false,
})

const citeOf = (e: Entry): ReadCites => ({ kind: e.kind === 'fill' ? 'booked' : 'waiting', id: e.id, day: e.day, shares: e.shares, price: parseUsd(e.price), orderPrice: null })

type Decision =
  | { kind: 'drop'; entry: Entry }
  | { kind: 'conflict'; entry: Entry; grewFrom?: number; several?: { count: number; shares: number } }

/**
 * Split extracted fills into fresh trades and re-detections of trades already
 * on the books. Called from ingestMrCapture inside the per-run lock, so the rows
 * it reads cannot move underneath it.
 * Booked fills are loaded before pending rows so a conflict prefers to cite a
 * booked fill over a still-pending row of the same trade.
 * An identified fill (capture-identity.ts) is first compared with the entries of its own order:
 * the same shares and price is a duplicate (dropped); fewer shares than the order's largest entry is an
 * older view (dropped); more shares is a grown order and another price at the same shares a price
 * discrepancy, each a conflict citing the entry (booked entries first). An order booked in several
 * fills is compared by their total instead: at least the read is an older view, less is a conflict
 * flagged `several` with no share proposal. Then the exact and loose
 * rules run for the rest, never joining two identified rows of different identity. Two fills of one
 * identity in one image are twins and take only those rules.
 */
export async function matchCapturedFills(
  repos: CaptureTradeReader,
  runId: number,
  extracted: readonly RawFill[],
  today: ISODate,
): Promise<CaptureMatch> {
  const { fresh, conflicts } = await matchCapturedFillsDetailed(repos, runId, extracted, today)
  return { fresh, conflicts }
}

/** `matchCapturedFills` with what happened to each fill, for the record of the read. */
export async function matchCapturedFillsDetailed(
  repos: CaptureTradeReader,
  runId: number,
  extracted: readonly RawFill[],
  today: ISODate,
): Promise<DetailedCaptureMatch> {
  const entries: Entry[] = []
  for (const b of await repos.fillRepo.listForRun(runId)) entries.push(fillEntry(b))
  const waiting = (await repos.pendingRepo.listPending()).filter((p) => p.runId === runId)
  // A broker row has no screenshot identity (`readOf`): it joins the exact and loose rules only.
  const evidence = await pendingEvidence('mr', waiting, repos)
  for (const p of waiting) entries.push(pendingEntry(p, readOf(evidence.get(p.id))))

  const ids = extracted.map(incomingIdentity)
  const seen = new Map<string, number>()
  for (const id of ids) if (id) for (const k of [id.raw, id.classed]) seen.set(k, (seen.get(k) ?? 0) + 1)
  const decided = new Map<number, Decision>()

  // Identity pre-pass: a fill alone of its identity in the image is compared with the entries of that order.
  extracted.forEach((f, i) => {
    const id = ids[i]!
    if (id === null || (seen.get(id.raw) ?? 0) !== 1 || (seen.get(id.classed) ?? 0) !== 1) return
    const same = entries.filter((e) => !e.used && sameOrder(id, e))
    if (same.length === 0) return
    for (const e of same) e.used = true
    const booked = same.filter((e) => e.kind === 'fill')
    if (booked.length > 1) {
      const total = booked.reduce((n, e) => n + e.shares, 0)
      const several = { count: booked.length, shares: total }
      decided.set(i, total >= f.shares ? { kind: 'drop', entry: booked[0]! } : { kind: 'conflict', entry: booked[0]!, several })
      return
    }
    const largest = same.reduce((a, e) => (e.shares > a.shares ? e : a))
    const identical = same.find((e) => e.shares === f.shares && e.price === canon(f.price))
    if (f.shares < largest.shares || identical) {
      decided.set(i, { kind: 'drop', entry: f.shares < largest.shares ? largest : identical! })
      return
    }
    const entry = same.find((e) => e.shares === f.shares) ?? same.find((e) => e.kind === 'fill') ?? same[0]!
    decided.set(i, entry.shares < f.shares ? { kind: 'conflict', entry, grewFrom: entry.shares } : { kind: 'conflict', entry })
  })

  // Identified fills go first in the exact and loose passes, so each takes an entry of its own order
  // before an unidentified one can.
  const order = extracted.map((_, i) => i).filter((i) => !decided.has(i))
    .sort((a, b) => (ids[a] === null ? 1 : 0) - (ids[b] === null ? 1 : 0))
  // Phase 1: exact signatures are true duplicates and are consumed first,
  // so a loose match can never steal a re-send of the same trade.
  const survivors: number[] = []
  for (const i of order) {
    const f = extracted[i]!
    const k = dedupKey(f.side, f.ticker, f.shares, f.price, f.date ?? today)
    const e = entries.find((x) => !x.used && x.exact === k && !otherOrder(ids[i]!, x))
    if (e) { e.used = true; decided.set(i, { kind: 'drop', entry: e }) } else survivors.push(i)
  }
  // Phase 2: what remains and still matches an existing trade on everything but price is a conflict, not a new row.
  for (const i of survivors) {
    const f = extracted[i]!
    const lk = looseKey(f.side, f.ticker, f.shares, f.date ?? today)
    const e = entries.find((x) => !x.used && x.loose === lk && !otherOrder(ids[i]!, x))
    if (e) { e.used = true; decided.set(i, { kind: 'conflict', entry: e }) }
  }

  const fresh: RawFill[] = []
  const conflicts: CaptureConflict[] = []
  const outcomes: FillOutcome[] = []
  extracted.forEach((f, i) => {
    const d = decided.get(i)
    if (d === undefined) { fresh.push(f); outcomes.push({ kind: 'fresh' }); return }
    if (d.kind === 'drop') { outcomes.push({ kind: 'duplicate', cite: citeOf(d.entry) }); return }
    outcomes.push({ kind: 'conflict', cite: citeOf(d.entry) })
    const base = {
      side: f.side, ticker: f.ticker, shares: f.shares, extractedPrice: canon(f.price),
      extractedFee: f.fee != null ? canon(f.fee) : null, filledOn: f.date ?? today,
      ...(d.grewFrom !== undefined ? { grewFrom: d.grewFrom } : {}),
      ...(d.several !== undefined ? { several: d.several } : {}),
    }
    const e = d.entry
    if (e.kind === 'fill') conflicts.push({ ...base, matchedKind: 'booked', bookedId: e.id, bookedPrice: e.price, correction: null })
    else conflicts.push({ ...base, matchedKind: 'pending', pendingId: e.id, pendingPrice: e.price })
  })
  return { fresh, conflicts, outcomes }
}
