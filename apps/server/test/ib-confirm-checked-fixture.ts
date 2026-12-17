import { DomainError } from '@st/core'
import { confirmCheckedIb } from '../src/domain/ib/confirm-checked'
import { beginWrite } from '../src/domain/ib/entry'
import { ibViewGroups } from '../src/domain/ib/pending-view'
import { PressAborted, type PressAccept, type PressBody, type PressGroup, type PressResult } from '../src/domain/pending-press'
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

/** A press that did not book the row: `kind` is the day's `error`, else its first refused key's error, else its status; `ask:<kind>` for an ask. */
export class RowRefused extends DomainError {
  constructor(kind: string, readonly result: PressResult) { super(kind) }
}

/**
 * Books one waiting row as the page does with only its box ticked: the group whose lines hold `L<id>` is pressed alone
 * (`take: [L<id>]`, `keep: [L<id>]` when `keep`, `accept: { day: <group day>, ...accept }` when `accept`). The `same` lines of that group are cleared, as every press clears them.
 * Answers the id of the screenshot fill it stored. A row not in the view throws `DomainError('ib-not-pending')`; a day that is not `done`, or an ask, throws `RowRefused`;
 * a `PressAborted` is thrown again as its `cause`, so `codeOf` sees the original error.
 */
export async function bookRow(t: ConfirmSetup, id: number, o: { keep?: boolean; accept?: Omit<PressAccept, 'day'> } = {}): Promise<number> {
  const run = (await t.f.repos.ibRunRepo.get(t.runId))!
  const key = L(id)
  const group = (await ibViewGroups(run, t.deps, (await beginWrite(run, t.deps)).parts)).find((g) => g.lines.some((l) => l.left?.key === key))
  if (group === undefined) throw new DomainError('ib-not-pending')
  const before = new Set(t.f.ib.fills.map((f) => f.id))
  const body: PressBody = {
    groups: [{ day: group.day, side: group.side, version: group.version, settle: null, take: [{ key }], delete: [], keep: o.keep === true ? [key] : [] }],
    accept: o.accept === undefined ? null : { day: group.day, ...o.accept },
  }
  let result: PressResult
  try {
    result = await confirmCheckedIb(run, body, t.deps)
  } catch (e) {
    throw e instanceof PressAborted ? e.cause : e
  }
  const day = result.days[0]
  if (result.ask !== null) throw new RowRefused(`ask:${result.ask.kind}`, result)
  if (day === undefined || day.status !== 'done') throw new RowRefused(day?.error ?? day?.refused[0]?.error ?? day?.status ?? 'not-run', result)
  const fill = t.f.ib.fills.find((f) => f.source === 'capture' && !before.has(f.id))
  if (fill === undefined) throw new RowRefused('no-fill', result)
  return fill.id
}
