import { confirmCheckedIb } from '../src/domain/ib/confirm-checked'
import { beginWrite } from '../src/domain/ib/entry'
import { ibViewGroups } from '../src/domain/ib/pending-view'
import type { PressAccept, PressBody, PressGroup, PressResult } from '../src/domain/pending-press'
import { type ConfirmSetup } from './ib-pending-confirm-fixture'

export const L = (id: number): string => `L${id}`
export const R = (id: number): string => `R${id}`

/** The ticks of a day (its group key is the day): left keys to take, right keys to delete, left keys whose screenshot to keep, the book indexes of an assumed day to settle as filled (`[]`: Nothing filled). */
export type Ticks = Record<string, { take?: string[]; delete?: string[]; keep?: string[]; settle?: number[] }>

/** The press tools over an IB fixture: `press(ticks, accept)` reads the view as a page does, sends every group with a tick or a `same` line, and presses. */
export function pressTools(t: ConfirmSetup) {
  const run = async () => (await t.f.repos.ibRunRepo.get(t.runId))!
  const groups = async () => ibViewGroups(await run(), t.deps, (await beginWrite(await run(), t.deps)).parts)
  const bodyOf = async (ticks: Ticks, accept: PressAccept | null = null): Promise<PressBody> => {
    const sent = (await groups()).filter((g) => ticks[g.key] !== undefined || g.lines.some((l) => l.kind === 'same'))
    return {
      groups: sent.map((g): PressGroup => ({
        day: g.day, side: g.side, version: g.version, settle: ticks[g.key]?.settle === undefined ? null : { filled: ticks[g.key]!.settle! },
        take: (ticks[g.key]?.take ?? []).map((key) => ({ key })), delete: ticks[g.key]?.delete ?? [], keep: ticks[g.key]?.keep ?? [],
      })),
      accept,
    }
  }
  /** The ticks a page that ticks every row it may (as-expected rows are pre-ticked there) would send: each day's left rows that are not greyed. */
  const allTicks = async (): Promise<Ticks> =>
    Object.fromEntries((await groups()).map((g) => [g.key, { take: g.lines.flatMap((l) => (l.left !== null && l.left.key.startsWith('L') && l.left.disabled === null ? [l.left.key] : [])) }]))
  const pressBody = async (body: PressBody): Promise<PressResult> => confirmCheckedIb(await run(), body, t.deps)
  const press = async (ticks: Ticks, accept: PressAccept | null = null): Promise<PressResult> => pressBody(await bodyOf(ticks, accept))
  const waiting = () => t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')
  const status = async (id: number) => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.status
  const pressAll = async (accept: PressAccept | null = null): Promise<PressResult> => press(await allTicks(), accept)
  return { groups, bodyOf, pressBody, press, pressAll, allTicks, waiting, status }
}

/** A group nobody built: it only follows a day that stops the press, so it is never read. */
export const laterGroup = (day: string): PressGroup => ({ day, side: null, version: '0'.repeat(16), take: [], delete: [], settle: null, keep: [] })
