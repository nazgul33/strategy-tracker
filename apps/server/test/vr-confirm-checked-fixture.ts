import { idOf, type PressBody, type PressGroup, type PressResult } from '../src/domain/pending-press'
import { confirmCheckedVr } from '../src/domain/vr/confirm-checked'
import { vrViewGroups } from '../src/domain/vr/pending-view'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { setup } from './vr-reads-fixture'
import { pressGroupsOf, shownRowsOf, type ShownRow as ShownRowOf } from './vr-http-press'

export { fill, ID, idf, img } from './vr-reads-fixture'

export const DAY = '2026-11-09'
/** The ticks of a group by group key: left keys to take, right keys to delete, left keys whose screenshot to keep. */
export type Ticks = Record<string, { take?: string[]; delete?: string[]; keep?: string[] }>

/** One waiting row read from the view's left sides: `ShownRow` plus `updatesFill`, the fill the row's line is an `update` of (its right side), not the removed list's field. */
export interface ShownRow extends ShownRowOf<bigint> {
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
  /** Ticks the named waiting rows in the view (an update line also deletes the fill it replaces; `keep` ids also keep their screenshot) and presses every group with a tick; a group with no ticked row, such as one whose only lines are `same` lines, is not sent (unlike `press`, which sends a group with a `same` line). */
  const pressRows = async (ids: readonly number[], keep: readonly number[] = []): Promise<PressResult> => {
    const sent = pressGroupsOf(await groups(), ids, keep, 'pressRows')
    const res = await confirmCheckedVr(s.run, { groups: sent, accept: null }, s.deps)
    if (!res.days.every((d) => d.status === 'done')) throw new Error('pressRows: ' + JSON.stringify(res.days))
    return res
  }
  /** The waiting rows as the view shows them (its left sides, oldest day first, then id): what the removed list read. */
  const shownRows = async (): Promise<ShownRow[]> => {
    const gs = await groups()
    const updates = new Map<number, { id: number; shares: number }>()
    for (const l of gs.flatMap((g) => g.lines)) if (l.kind === 'update' && l.left !== null && l.right !== null) updates.set(idOf(l.left.key), { id: idOf(l.right.key), shares: l.right.shares })
    return shownRowsOf(gs).map((r) => ({ ...r, updatesFill: updates.get(r.id) ?? null }))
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
