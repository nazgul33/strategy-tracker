import type { PressBody, PressGroup, PressResult } from '../src/domain/pending-press'
import { confirmCheckedVr } from '../src/domain/vr/confirm-checked'
import { vrViewGroups } from '../src/domain/vr/pending-view'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { setup } from './vr-reads-fixture'

export { fill, ID, idf, img } from './vr-reads-fixture'

export const DAY = '2026-11-09'
/** The ticks of a group by group key: left keys to take, right keys to delete, left keys whose screenshot to keep. */
export type Ticks = Record<string, { take?: string[]; delete?: string[]; keep?: string[] }>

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
  const row = async (over: Partial<NewVrPending> = {}): Promise<number> => {
    const [id] = await s.repos.vrPendingRepo.insertMany([{
      runId: s.runId, captureId: 7, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: null, ...over,
    }])
    return id!
  }
  const waiting = () => s.repos.vrPendingRepo.listForRun(s.runId, 'pending')
  const fills = () => s.repos.vrFillRepo.listForRun(s.runId)
  return { groups, bodyOf, press, pressAll, row, waiting, fills }
}

/** The reads fixture of a VR run with the press on top. */
export async function pressSetup(opts: Parameters<typeof setup>[0] = {}) {
  const s = await setup(opts)
  return { ...s, ...pressTools(s) }
}
export type PressSetup = Awaited<ReturnType<typeof pressSetup>>
