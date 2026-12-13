import { entryIdentity } from './capture-identity'
import type { VrExisting } from './capture-match'
import type { VrFillRow, VrPendingRow, VrRepos, VrShownRow } from './repo-types'

/** The booked fill a waiting row updates: its id and its executed shares. */
export interface VrUpdatedFill { id: number; shares: number }

const identityOf = (x: Pick<VrFillRow, 'filledOn' | 'orderType' | 'orderedShares' | 'orderPrice' | 'orderTime'>): string | null =>
  entryIdentity({ kind: 'booked', side: 'buy', shares: 0, price: 0n, ...x } satisfies VrExisting)

/**
 * The booked fill each waiting row updates (pure). A shown record of the row's capture with `updates` and a `fillId` names the entry updated; the
 * row is the updating row when it has the day and side of the record and the identity of that fill (an identity is unique within one screenshot, so
 * the first waiting row of an identity within one capture, lowest id, is taken; a row's answer depends only on its own capture's rows). A fill gone since, or edited to another identity or day, updates nothing.
 */
export function updatedFillsOf(rows: readonly VrPendingRow[], shown: readonly VrShownRow[], fills: readonly VrFillRow[]): Map<number, VrUpdatedFill> {
  const byId = new Map(fills.map((f) => [f.id, f]))
  const out = new Map<number, VrUpdatedFill>()
  const taken = new Set<string>()
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    if (r.status !== 'pending' || !r.dateRead) continue
    const mine = identityOf(r)
    if (mine === null) continue
    for (const s of shown) {
      if (!s.updates || s.fillId === null || s.captureId !== r.captureId || s.runId !== r.runId || s.filledOn !== r.filledOn || s.side !== r.side || taken.has(`${r.captureId}:${s.fillId}`)) continue
      const f = byId.get(s.fillId)
      if (f === undefined || f.runId !== r.runId || f.side !== r.side || identityOf(f) !== mine) continue
      taken.add(`${r.captureId}:${f.id}`)
      out.set(r.id, { id: f.id, shares: f.shares })
      break
    }
  }
  return out
}

/** Reads what `updatedFillsOf` needs; nothing is read for no rows. */
export async function loadUpdatedFills(
  runId: number, rows: readonly VrPendingRow[], repos: Pick<VrRepos, 'vrFillRepo' | 'vrCaptureShownRepo'>,
): Promise<Map<number, VrUpdatedFill>> {
  if (rows.length === 0) return new Map()
  const from = rows.reduce((a, r) => (r.filledOn < a ? r.filledOn : a), rows[0]!.filledOn)
  const [shown, fills] = await Promise.all([repos.vrCaptureShownRepo.listForRun(runId, from), repos.vrFillRepo.listForRun(runId)])
  return updatedFillsOf(rows, shown, fills)
}
