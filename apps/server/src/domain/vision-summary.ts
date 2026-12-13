import { editedFields, type EditedField } from './vision-records'
import type { CallOutcome, CaptureReadRow, PendingStrategy, ReadDisposition, VisionDecisionRow } from './vision-records-types'

export type FailedOutcome = 'empty' | 'unparseable' | 'incompatible' | 'http' | 'timeout'
const FAILED: readonly FailedOutcome[] = ['empty', 'unparseable', 'incompatible', 'http', 'timeout']
const EDITED_FIELDS: readonly EditedField[] = ['side', 'shares', 'price', 'date', 'fee', 'orderPrice']

/** The accuracy figures of one set of calls (all of a strategy's, or those of one model and prompt version). */
export interface VisionFigures {
  /** Reads attempted: calls that reached the service (not-configured ones are counted apart). */
  calls: number
  failed: Record<FailedOutcome, number>
  /** Calls that found vision not set up. */
  notConfigured: number
  /** Valid fills the calls returned. */
  fills: number
  /** Rows the model returned that validation refused. */
  invalid: number
  /** Reads that became a waiting row. */
  rows: number
  bookedAsRead: number
  bookedEdited: number
  editedBy: Record<EditedField, number>
  rejected: number
  conflicts: { applied: number; dismissed: number }
  setAside: number
  /** Reads dropped as already known or as a copy within the screenshot. */
  duplicates: number
  /** Every non-legacy read of the calls (any disposition, other-ticker reads included): the base of the two counts below. */
  reads: number
  /** Reads with no date. */
  dateNotRead: number
  /** Reads with no fee. */
  feeNotRead: number
  /** Rows (`row` reads) and conflict reads with no decision: waiting rows, open corrections and rows removed without a decision. */
  open: number
}

export interface VisionSummary extends VisionFigures {
  /** Mask calls of the period, all strategies, Telegram photos only (a web upload is masked from its read's own answer, with no call): a mask call is made before the photo is routed, so it has no strategy. */
  mask: { calls: number; failed: number }
  /** The same figures per model and prompt version, only when more than one appears in the period. */
  byVersion: Array<{ model: string; promptVersion: string } & VisionFigures>
}

export interface CallGroup { model: string; promptVersion: string; outcome: CallOutcome; calls: number; fills: number; invalid: number }
export interface MaskGroup { outcome: CallOutcome; calls: number }
export interface ReadGroup { model: string; promptVersion: string; disposition: ReadDisposition; reads: number; dateNotRead: number; feeNotRead: number }
/** A read with its latest decision and the version of the call that made it. */
export interface DecidedRead { model: string; promptVersion: string; read: CaptureReadRow; decision: VisionDecisionRow }

/**
 * What the summary reads: the read calls of a strategy in a period (a plain UTC stamp bound, null for no bound; by `called_at`), the non-legacy reads of
 * those calls and the latest decision of each decided read. Calls with model `legacy` and reads with `legacy` set are never returned. The groups are
 * counted by the database, so only the decided reads (one row each) are loaded.
 */
export interface VisionSummaryRepo {
  callGroups(strategy: PendingStrategy, from: string | null, to: string | null): Promise<CallGroup[]>
  maskGroups(from: string | null, to: string | null): Promise<MaskGroup[]>
  readGroups(strategy: PendingStrategy, from: string | null, to: string | null): Promise<ReadGroup[]>
  decidedReads(strategy: PendingStrategy, from: string | null, to: string | null): Promise<DecidedRead[]>
}

export interface SummaryDeps { visionSummaryRepo: VisionSummaryRepo }

const zeroFigures = (): VisionFigures => ({
  calls: 0, failed: { empty: 0, unparseable: 0, incompatible: 0, http: 0, timeout: 0 }, notConfigured: 0, fills: 0, invalid: 0, rows: 0,
  bookedAsRead: 0, bookedEdited: 0, editedBy: { side: 0, shares: 0, price: 0, date: 0, fee: 0, orderPrice: 0 }, rejected: 0,
  conflicts: { applied: 0, dismissed: 0 }, setAside: 0, duplicates: 0, reads: 0, dateNotRead: 0, feeNotRead: 0, open: 0,
})

const stamp = (d: Date | null): string | null => d === null ? null : d.toISOString().slice(0, 19).replace('T', ' ')

/**
 * The accuracy summary of a strategy's reads whose call was made from `from` to `to` (null: no bound). A read decided twice counts by its latest
 * decision. A conflict read is counted under `conflicts` only (its decision is an MR correction applied or dismissed, not a booking); a read that
 * became a waiting row, was decided and is of any other disposition counts as booked or rejected.
 */
export async function summarize(strategy: PendingStrategy, from: Date | null, to: Date | null, deps: SummaryDeps): Promise<VisionSummary> {
  const repo = deps.visionSummaryRepo
  const [lo, hi] = [stamp(from), stamp(to)]
  const [calls, masks, reads, decided] = await Promise.all([
    repo.callGroups(strategy, lo, hi), repo.maskGroups(lo, hi), repo.readGroups(strategy, lo, hi), repo.decidedReads(strategy, lo, hi),
  ])

  const total = zeroFigures()
  const versions = new Map<string, { model: string; promptVersion: string; figures: VisionFigures }>()
  const figuresOf = (model: string, promptVersion: string): VisionFigures => {
    const key = `${model}\u0000${promptVersion}`
    let v = versions.get(key)
    if (v === undefined) { v = { model, promptVersion, figures: zeroFigures() }; versions.set(key, v) }
    return v.figures
  }
  const both = (model: string, promptVersion: string, apply: (f: VisionFigures) => void) => {
    apply(total)
    apply(figuresOf(model, promptVersion))
  }

  for (const g of calls) {
    if (g.outcome === 'not-configured') { total.notConfigured += g.calls; continue }
    both(g.model, g.promptVersion, (f) => {
      f.calls += g.calls
      f.fills += g.fills
      f.invalid += g.invalid
      if ((FAILED as readonly string[]).includes(g.outcome)) f.failed[g.outcome as FailedOutcome] += g.calls
    })
  }
  for (const g of reads) {
    both(g.model, g.promptVersion, (f) => {
      f.reads += g.reads
      f.dateNotRead += g.dateNotRead
      f.feeNotRead += g.feeNotRead
      if (g.disposition === 'row' || g.disposition === 'conflict') f.open += g.reads
      if (g.disposition === 'row') f.rows += g.reads
      else if (g.disposition === 'set-aside') f.setAside += g.reads
      else if (g.disposition === 'duplicate' || g.disposition === 'copy') f.duplicates += g.reads
    })
  }
  for (const d of decided) {
    both(d.model, d.promptVersion, (f) => {
      const { read, decision } = d
      if (read.disposition === 'row' || read.disposition === 'conflict') f.open -= 1
      if (read.disposition === 'conflict') {
        if (decision.outcome === 'confirmed') f.conflicts.applied += 1
        else f.conflicts.dismissed += 1
      } else if (decision.outcome === 'rejected') f.rejected += 1
      // A confirmed decision with no booked values (old data) has nothing to compare and is left out.
      else if (decision.final !== null) {
        const fields = editedFields(read, decision.final, decision.feeOverridden)
        if (fields.length === 0) f.bookedAsRead += 1
        else {
          f.bookedEdited += 1
          for (const field of EDITED_FIELDS) if (fields.includes(field)) f.editedBy[field] += 1
        }
      }
    })
  }

  // A mask call that found vision not set up is not a check that was made (as for reads, it is not counted).
  const made = masks.filter((m) => m.outcome !== 'not-configured')
  const mask = { calls: made.reduce((n, m) => n + m.calls, 0), failed: made.filter((m) => m.outcome !== 'ok').reduce((n, m) => n + m.calls, 0) }
  const byVersion = versions.size > 1
    ? [...versions.values()].map((v) => ({ model: v.model, promptVersion: v.promptVersion, ...v.figures })).sort((a, b) => b.calls - a.calls || a.model.localeCompare(b.model) || a.promptVersion.localeCompare(b.promptVersion))
    : []
  return { ...total, mask, byVersion }
}
