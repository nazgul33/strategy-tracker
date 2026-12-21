import type { ISODate, RunState } from '@st/core'
import type { BookingDeps } from './booking'
import type { CorrectionRow } from './correction-types'
import {
  correctionItem, correctionPlace, fillItem, isUndatedRow, markNotLast, newestOfBuckets, rowItem, type ImageFlags, type Placed,
} from './mr-pending-view-items'
import { heldShares } from './mr-split'
import { isBrokerRow, pendingEvidence } from './pending-evidence'
import { loadStateOrNull, pendingPicks } from './pending-picks'
import {
  groupKey, groupVersion, linesOf, shotOrdinals, undatedDayOf, type MrViewAnswer, type MrViewRun, type ViewGroup, type ViewItem,
} from './pending-view'
import type { FillRow, PendingRow, RunRow } from './repo-types'

/** `defaultCostPpm` is the press's: the view reads no cost. */
export interface MrViewDeps extends BookingDeps {
  defaultCostPpm: number
  repos: BookingDeps['repos'] & { captureImageRepo: { existingIds(ids: number[]): Promise<Set<number>>; keptIds(ids: number[]): Promise<Set<number>> } }
}

/** The page's one read of every waiting row and open correction; each run keeps its own. `state`: the run's state when the page read it (null: unreadable); absent, the function reads it when it needs it. */
export interface MrPageRead { pendings: readonly PendingRow[]; opens: readonly CorrectionRow[]; state?: RunState | null }

type Side = 'buy' | 'sell'

interface Bucketed { day: ISODate; side: Side; rows: Placed[]; corrections: { c: CorrectionRow; fill: FillRow | undefined }[] }

/**
 * The groups of one run, oldest day first, buys before sells (spec D1, D2, D-MR): the day's waiting rows and open corrections on the left, the run's fills
 * of that day and side on the right. `days` keeps only those days (the press rebuilds one day).
 */
export async function mrRunGroups(run: RunRow, deps: MrViewDeps, days?: readonly string[], read?: MrPageRead): Promise<ViewGroup[]> {
  const repos = deps.repos, today = deps.today
  const [pendings, opens, fills] = await Promise.all([
    read?.pendings ?? repos.pendingRepo.listPending(), read?.opens ?? repos.correctionRepo.listOpen(), repos.fillRepo.listForRun(run.id),
  ])
  const rows = pendings.filter((p) => p.runId === run.id)
  const corrections = opens.filter((c) => c.runId === run.id)
  if (rows.length === 0 && corrections.length === 0) return []
  const captureIds = [...new Set([...rows.map((r) => r.captureId), ...corrections.map((c) => c.captureId)].filter((id): id is number => id !== null))]
  const [reads, withImage, kept, state] = await Promise.all([
    pendingEvidence('mr', rows, repos), repos.captureImageRepo.existingIds(captureIds), repos.captureImageRepo.keptIds(captureIds),
    read?.state !== undefined ? Promise.resolve(read.state) : rows.length === 0 ? Promise.resolve(null) : loadStateOrNull(repos, run.id),
  ])
  const flagsOf = (captureId: number | null): ImageFlags => ({ hasImage: captureId !== null && withImage.has(captureId), imageKept: captureId !== null && kept.has(captureId) })
  const fillOf = new Map(fills.map((f) => [f.id, f]))

  const undated = new Map(rows.map((r) => [r.id, isUndatedRow(r, reads.get(r.id))]))
  const placedCorrections = corrections.map((c) => ({ c, fill: fillOf.get(c.fillId) }))
  const shotDay = undatedDayOf([
    ...rows.flatMap((r) => (r.captureId === null ? [] : [{ captureId: r.captureId, dated: !undated.get(r.id)!, day: r.filledOn as string }])),
    ...placedCorrections.flatMap(({ c, fill }) => (c.captureId === null ? [] : [{ captureId: c.captureId, dated: true, day: correctionPlace(c, fill).day as string }])),
  ])
  const dayOf = (r: (typeof rows)[number]): { day: ISODate; placed: boolean } => {
    const onShot = undated.get(r.id)! && r.captureId !== null ? (shotDay(r.captureId) as ISODate | null) : null
    return { day: onShot ?? r.filledOn, placed: onShot !== null }
  }

  const picks = await pendingPicks(repos, run.id, rows.map((r) => ({ ...r, filledOn: dayOf(r).day, read: reads.get(r.id) })), today, state)
  const buysOfCapture = new Map<number, number>()
  for (const r of rows) if (r.side === 'buy' && r.captureId !== null) buysOfCapture.set(r.captureId, (buysOfCapture.get(r.captureId) ?? 0) + 1)

  const buckets = new Map<string, Bucketed>()
  const bucket = (day: ISODate, side: Side): Bucketed => {
    const key = groupKey(day, side)
    if (!buckets.has(key)) buckets.set(key, { day, side, rows: [], corrections: [] })
    return buckets.get(key)!
  }
  for (const row of rows) {
    const { day, placed } = dayOf(row)
    bucket(day, row.side).rows.push({ row, read: reads.get(row.id), day, ordinal: null, placed, undated: undated.get(row.id)! })
  }
  for (const pc of placedCorrections) {
    const { day, side } = correctionPlace(pc.c, pc.fill)
    bucket(day, side).corrections.push(pc)
  }

  const newest = newestOfBuckets(fills)
  const keys = [...buckets.keys()].filter((k) => days === undefined || days.includes(buckets.get(k)!.day)).sort((a, b) => {
    const [da, sa] = a.split(':'), [db, sb] = b.split(':')
    return da! === db! ? (sa === sb ? 0 : sa === 'buy' ? -1 : 1) : da! < db! ? -1 : 1
  })
  const groups: ViewGroup[] = []
  for (const key of keys) {
    const { day, side, rows: mine, corrections: cors } = buckets.get(key)!
    const shotIds = [...mine.map((p) => p.row.captureId), ...cors.map(({ c }) => c.captureId)].filter((id): id is number => id !== null)
    const ordinals = shotOrdinals(shotIds)
    const brokerFills = fills.filter((f) => f.filledOn === day && f.side === side && f.source === 'broker')
    const left: ViewItem[] = [
      ...mine.map((p) => ({
        ...rowItem(
          { ...p, ordinal: p.row.captureId === null ? null : ordinals.get(p.row.captureId)! }, run, today, flagsOf(p.row.captureId), picks.get(p.row.id)!,
          p.row.side === 'buy' && p.row.captureId !== null && buysOfCapture.get(p.row.captureId)! >= 2,
        ),
        ...(isBrokerRow(p.row) ? { apart: brokerFills.map((f) => `R${f.id}`) } : {}),
      })),
      ...cors.map(({ c, fill }) => correctionItem(c, fill, run, c.captureId === null ? null : ordinals.get(c.captureId)!, flagsOf(c.captureId))),
    ]
    const right = fills.filter((f) => f.filledOn === day && f.side === side).map((f) => fillItem(f, run))
    const { lines, why } = linesOf(side, left, right, (line) => markNotLast(line, fills, newest))
    // A second open correction on one fill finds its fill taken by the first (links pair first): it has no fill to apply to, and the press refuses a correction taken alone.
    // One whose link crossed another link leaves its fill free, on a line of its own: it is hand only `crossed`, not greyed (dismissing it would not be the reason).
    const taken = new Set(lines.flatMap((l) => (l.left !== null && l.right !== null ? [l.right.key] : [])))
    const fillKeyOf = new Map(cors.map(({ c }) => [`C${c.id}`, `R${c.fillId}`]))
    for (const line of lines) {
      if (line.left === null || line.right !== null || line.left.disabled !== null || !line.left.key.startsWith('C')) continue
      if (!taken.has(fillKeyOf.get(line.left.key) ?? '')) continue
      line.left.disabled = 'correction-unpaired'
      line.left.handOnly = null
    }
    const shots = [...ordinals].map(([captureId, ordinal]) => ({ ordinal, captureId, rows: shotIds.filter((id) => id === captureId).length }))
    const body: Omit<ViewGroup, 'version'> = { key, runId: run.id, day, side, shots, lines, why, beforeCycle: false, assumed: null, replaced: [], unmatched: [] }
    groups.push({ ...body, version: await groupVersion(body, 'mr') })
  }
  return groups
}

/** Every MR run with a waiting row or an open correction, by run id, with its groups; `runId` keeps one run. */
export async function mrPendingView(deps: MrViewDeps, runId?: number): Promise<MrViewAnswer> {
  const [pendings, opens] = await Promise.all([deps.repos.pendingRepo.listPending(), deps.repos.correctionRepo.listOpen()])
  const ids = [...new Set([...pendings.map((p) => p.runId), ...opens.map((c) => c.runId)])].filter((id) => runId === undefined || id === runId).sort((a, b) => a - b)
  const runs: MrViewRun[] = []
  for (const id of ids) {
    const run = await deps.repos.runRepo.get(id)
    if (run === null) continue
    const state = await loadStateOrNull(deps.repos, run.id)
    runs.push({
      runId: run.id, name: run.name, ticker: run.ticker, status: run.status, costPpm: run.costPpm,
      held: state === null ? null : { buckets: state.buckets.filter((b) => b.state !== 'empty').length, total: state.buckets.length, shares: heldShares(state) },
      groups: await mrRunGroups(run, deps, undefined, { pendings, opens, state }),
    })
  }
  return { today: deps.today, runs }
}
