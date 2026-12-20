import { idOf, type PressBody, type PressGroup, type PressResult } from '../src/domain/pending-press'
import type { MarkTag } from '../src/domain/pending-view'
import { confirmCheckedVr } from '../src/domain/vr/confirm-checked'
import { vrViewGroups } from '../src/domain/vr/pending-view'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { setup } from './vr-reads-fixture'

export { fill, ID, idf, img } from './vr-reads-fixture'

export const DAY = '2026-11-09'
/** The ticks of a group by group key: left keys to take, right keys to delete, left keys whose screenshot to keep. */
export type Ticks = Record<string, { take?: string[]; delete?: string[]; keep?: string[] }>

/** One waiting row as the old list showed it, read from the view's left sides. */
export interface ShownRow {
  id: number; captureId: number | null; side: 'buy' | 'sell'; shares: number; price: bigint | null; fee: number | null; filledOn: string; orderPrice: bigint | null
  dateRead: boolean
  dupPrice: bigint | null
  dupOf: { price: bigint; kind: string | null; on: string | null; shares: number | null; orderPrice: bigint | null } | null
  hasImage: boolean; imageKept: boolean; edited: boolean
  updatesFill: { id: number; shares: number } | null
}

type PressBase = { run: Parameters<typeof vrViewGroups>[0]; runId: number; repos: Parameters<typeof vrViewGroups>[1]['repos']; deps: Parameters<typeof vrViewGroups>[1] }

/** The press tools over any VR fixture with a run, its repos and its deps: `press(ticks)` reads the view, sends every group with a tick or a `same` line, and presses. */
export function pressTools(s: PressBase) {
  const groups = () => vrViewGroups(s.run, s.deps)
  const bodyOf = async (ticks: Ticks): Promise<PressBody> => {
    const sent = (await groups()).filter((g) => ticks[g.key] !== undefined || g.lines.some((l) => l.kind === 'same'))
    return {
      groups: sent.map((g): PressGroup => ({
        day: g.day, side: g.side, version: g.version, settle: null,
        take: (ticks[g.key]?.take ?? []).map((key) => ({ key })), delete: ticks[g.key]?.delete ?? [], keep: ticks[g.key]?.keep ?? [],
      })),
      accept: null,
    }
  }
  const press = async (ticks: Ticks): Promise<PressResult> => confirmCheckedVr(s.run, await bodyOf(ticks), s.deps)
  /** Ticks every waiting row of the view (an update line also deletes the fill it replaces) and presses: what booking all the waiting rows by hand comes to. */
  const pressAll = async (): Promise<PressResult> => {
    const ticks: Ticks = {}
    for (const g of await groups()) {
      ticks[g.key] = {
        take: g.lines.filter((l) => l.left !== null && l.kind !== 'same').map((l) => l.left!.key),
        delete: g.lines.filter((l) => l.kind === 'update').map((l) => l.right!.key),
      }
    }
    return press(ticks)
  }
  /** Ticks the named waiting rows in the view (an update line also deletes the fill it replaces; `keep` ids also keep their screenshot) and presses every group with a tick. */
  const pressRows = async (ids: readonly number[], keep: readonly number[] = []): Promise<PressResult> => {
    const view = await groups()
    const lefts = new Map(view.flatMap((g) => g.lines.flatMap((l) => (l.left === null ? [] : [[idOf(l.left.key), l.left] as const]))))
    for (const id of ids) {
      const left = lefts.get(id)
      if (left === undefined) throw new Error(`pressRows: row ${id} is not in the view`)
      if (left.disabled !== null) throw new Error(`pressRows: row ${id} is disabled: ${left.disabled}`)
    }
    const sent: PressGroup[] = []
    for (const g of view) {
      const ticked = g.lines.filter((l) => l.left !== null && ids.includes(idOf(l.left.key)))
      if (ticked.length === 0) continue
      const keys = ticked.map((l) => l.left!.key)
      sent.push({
        day: g.day, side: g.side, version: g.version, settle: null,
        take: keys.map((key) => ({ key })), delete: ticked.filter((l) => l.kind === 'update').map((l) => l.right!.key), keep: keys.filter((key) => keep.includes(idOf(key))),
      })
    }
    const res = await confirmCheckedVr(s.run, { groups: sent, accept: null }, s.deps)
    if (!res.days.every((d) => d.status === 'done')) throw new Error('pressRows: ' + JSON.stringify(res.days))
    return res
  }
  /** The waiting rows as the view shows them (its left sides, oldest day first, then id): what the removed list read. */
  const shownRows = async (): Promise<ShownRow[]> => {
    const rows = (await groups()).flatMap((g) => g.lines.flatMap((l): ShownRow[] => {
      const v = l.left
      if (v === null) return []
      const mark = v.tags.find((t): t is MarkTag => t.t === 'mark')
      return [{
        id: idOf(v.key), captureId: v.captureId, side: v.side, shares: v.shares, price: v.price, fee: v.fee, filledOn: v.filledOn, orderPrice: v.orderPrice,
        dateRead: !v.tags.some((t) => t.t === 'undated'), dupPrice: mark?.price ?? null,
        dupOf: mark === undefined ? null : { price: mark.price, kind: mark.kind, on: mark.on, shares: mark.shares, orderPrice: mark.orderPrice ?? null },
        hasImage: v.hasImage, imageKept: v.imageKept, edited: v.edited, updatesFill: l.kind === 'update' && l.right !== null ? { id: idOf(l.right.key), shares: l.right.shares } : null,
      }]
    }))
    return rows.sort((a, b) => (a.filledOn === b.filledOn ? a.id - b.id : a.filledOn < b.filledOn ? -1 : 1))
  }
  const row = async (over: Partial<NewVrPending> = {}): Promise<number> => {
    const [id] = await s.repos.vrPendingRepo.insertMany([{
      runId: s.runId, captureId: 7, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: null, ...over,
    }])
    return id!
  }
  const waiting = () => s.repos.vrPendingRepo.listForRun(s.runId, 'pending')
  const fills = () => s.repos.vrFillRepo.listForRun(s.runId)
  return { groups, bodyOf, press, pressAll, pressRows, shownRows, row, waiting, fills }
}

/** The reads fixture of a VR run with the press on top. */
export async function pressSetup(opts: Parameters<typeof setup>[0] = {}) {
  const s = await setup(opts)
  return { ...s, ...pressTools(s) }
}
export type PressSetup = Awaited<ReturnType<typeof pressSetup>>
