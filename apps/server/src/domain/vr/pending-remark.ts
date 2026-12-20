import type { ISODate } from '@st/core'
import { matchVrCapture, storedFill, vrEntryOf } from './capture-identity'
import { markOf, type VrMark } from './capture-match'
import { markColumns, storedMark, withoutConfirmed, type VrShownMark } from './pending-dups'
import type { VrFillRow, VrPendingRow, VrRepos } from './repo-types'

/**
 * The marks of an edited waiting row (`edited` holds its new values, `before` its day and side as they were) and of the waiting rows of its
 * capture on the day and side it has now or had (the pairs a twin or a copy can mark each other in): the intake matcher run for the capture's
 * waiting rows, in id order, against the entries as they stand (the booked fills its own capture's confirmed rows did not make, and the waiting
 * and rejected rows of other screenshots). So the twin pairing is worked out as at intake: the first row in canonical order leads and carries
 * none, the others cite it; of rows that are exact copies the first (by fee read, then id) is kept and the others are marked twins. A row the
 * matcher would drop cites the entry it equals. The map holds the edited row and those siblings; the caller stores what differs.
 * A row with no screenshot (a broker row) is in none of these rules: its map holds only itself, with no mark, and no row of another capture is
 * matched against it.
 */
export async function remarkVrRows(
  runId: number, edited: VrPendingRow, before: Pick<VrPendingRow, 'filledOn' | 'side'>, repos: Pick<VrRepos, 'vrFillRepo' | 'vrPendingRepo'>, today: ISODate,
): Promise<Map<number, VrMark | null>> {
  if (edited.captureId === null) return new Map([[edited.id, null]])
  const [booked, rows] = await Promise.all([repos.vrFillRepo.listForRun(runId), repos.vrPendingRepo.listForRun(runId)])
  const own = rows.filter((r) => r.captureId === edited.captureId)
  const left = withoutConfirmed(booked, own.filter((r) => r.status === 'confirmed').sort((a, b) => a.id - b.id))
  const others = rows.filter((r) => r.captureId !== null && r.captureId !== edited.captureId)
  const existing = [
    ...left.map(vrEntryOf('booked')),
    ...others.filter((r) => r.status === 'pending').map(vrEntryOf('waiting')),
    ...others.filter((r) => r.status === 'rejected').map(vrEntryOf('rejected')),
  ]
  const waiting = [...own.filter((r) => r.status === 'pending' && r.id !== edited.id), edited].sort((a, b) => a.id - b.id)
  const raws = new Map(waiting.map((r) => [r.id, storedFill(r)]))
  const m = matchVrCapture(existing, waiting.map((r) => raws.get(r.id)!), today)
  const out = new Map<number, VrMark | null>()
  for (const r of waiting) {
    const fill = raws.get(r.id)!
    const inGroup = r.id === edited.id || (r.side === edited.side && r.filledOn === edited.filledOn) || (r.side === before.side && r.filledOn === before.filledOn)
    if (!inGroup) continue
    const kept = m.rows.find((k) => k.fill === fill)
    const dropped = m.drops.find((d) => d.fill === fill)
    out.set(r.id, kept ? kept.mark : dropped ? markOf(dropped.entry) : { kind: 'twin', price: r.price, on: r.filledOn, shares: r.shares, orderPrice: r.orderPrice })
  }
  return out
}

/**
 * After a press stamped order identities onto typed fills (D23): a waiting row whose stored mark cites a stamped fill (a booked mark, or a legacy one
 * with no kind, at the fill's day, price and shares) took it as a fill with no order identity, which it no longer is. Its mark is worked out again as
 * at intake (`remarkVrRows`, with each fill's full order identity), and stored where it differs. The caller holds the run lock.
 */
export async function remarkAfterStamp(
  runId: number, stamped: readonly Pick<VrFillRow, 'side' | 'shares' | 'price' | 'filledOn'>[], repos: Pick<VrRepos, 'vrFillRepo' | 'vrPendingRepo'>, today: ISODate,
): Promise<void> {
  const citing = (r: VrPendingRow, f: Pick<VrFillRow, 'side' | 'shares' | 'price' | 'filledOn'>): boolean =>
    r.side === f.side && r.filledOn === f.filledOn && r.dupPrice === f.price && (r.dupKind === 'booked' || r.dupKind === null) && (r.dupOn ?? f.filledOn) === f.filledOn && (r.dupShares ?? f.shares) === f.shares
  const hit = (await repos.vrPendingRepo.listForRun(runId, 'pending')).filter((r) => r.captureId !== null && stamped.some((f) => citing(r, f)))
  const wanted = new Set(hit.map((r) => r.id))
  const marks = new Map<number, VrMark | null>()
  const done = new Set<string>()
  for (const row of hit) {
    const group = JSON.stringify([row.captureId, row.filledOn, row.side])
    if (done.has(group)) continue
    done.add(group)
    for (const [id, mark] of await remarkVrRows(runId, row, row, repos, today)) if (wanted.has(id)) marks.set(id, mark)
  }
  await storeSiblingMarks(runId, null, marks, repos)
}

const sameMark = (a: VrShownMark | null, b: VrMark | null): boolean =>
  a === null || b === null ? a === b : a.kind === b.kind && a.price === b.price && a.on === b.on && a.shares === b.shares && a.orderPrice === b.orderPrice

/** Stores the marks `remarkVrRows` worked out on the waiting rows of the run other than `id` (null: no row is skipped), where they differ from the stored ones (the caller holds the run lock and stores the row `id` itself). */
export async function storeSiblingMarks(runId: number, id: number | null, marks: ReadonlyMap<number, VrMark | null>, repos: Pick<VrRepos, 'vrPendingRepo'>): Promise<void> {
  for (const sibling of (await repos.vrPendingRepo.listForRun(runId, 'pending')).filter((r) => (id === null || r.id !== id) && marks.has(r.id))) {
    const mark = marks.get(sibling.id) ?? null
    if (sameMark(storedMark(sibling), mark)) continue
    const { side, shares, price, fee, filledOn } = sibling
    await repos.vrPendingRepo.update(runId, sibling.id, { side, shares, price, fee, filledOn, ...markColumns(mark) })
  }
}
