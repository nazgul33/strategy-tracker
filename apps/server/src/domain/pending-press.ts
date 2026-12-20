import { DomainError, isIsoDate } from '@st/core'
import { readAccept, type IbCycleEndBlockedDay, type IbCycleEndBookDay } from './ib/write-errors'
import { groupKey, type ViewGroup, type ViewSide, type ViewStrategy } from './pending-view'

export interface TakeTick { key: string; bucketIdx?: number | null; bucketIntent?: 'start' | 'add' | null }
export interface PressGroup { day: string; side: 'buy' | 'sell' | null; version: string; take: TakeTick[]; delete: string[]; settle: { filled: number[] } | null; keep: string[] }
export interface PressAccept { day: string; acceptCycleEnd?: true | string; acceptEarlyLoss?: boolean; rebookLater?: boolean }
export interface PressBody { groups: PressGroup[]; accept: PressAccept | null }

export interface RefusedKey { key: string; error: string; by?: string; on?: string; closedOn?: string; endsOn?: string; days?: IbCycleEndBlockedDay[] }
export type DayStatus = 'done' | 'refused' | 'stale' | 'not-run'
export interface DayCounts { booked: number; deleted: number; cleared: number; applied: number; settled: number }
/** `error`: the code of a refused day as a whole, set whenever the status is `refused` (it survives a day with no ticked key to carry it). */
export interface DayResult extends DayCounts { day: string; groups: string[]; status: DayStatus; refused: RefusedKey[]; error?: string }
/** `later`: the body's days after the asking day. `moves`: the stored ids of the fills a `rebookLater` repeat moves into the next cycle (the rebook path only). */
export type IbAsk =
  | { day: string; kind: 'cycle-end'; endsOn: string; seq: number; book: IbCycleEndBookDay[]; token: string; leaves: string[]; later: string[]; moves?: number[] }
  | { day: string; kind: 'early-loss'; dates: string[] }
  | { day: string; kind: 'rebook-later'; endsOn: string; later: string[]; moves?: number[] }
export interface PressResult { days: DayResult[]; ask: IbAsk | null; resent?: boolean; delivered?: boolean }

/** The day's groups are not what the body saw: nothing of the day is written (`pending-view-changed`). */
export class DayStale extends Error {}
/** The day's write was refused: nothing of it is written; `refused` names the lines. */
export class DayRefused extends Error {
  /** `error`: the day's own code; unset, the first refused key's code that is not `pending-day-held` stands for it. */
  constructor(readonly refused: RefusedKey[], readonly error?: string) { super('day-refused') }
}
/** The day's write needs an answer from the owner first (IB). */
export class DayAsks extends Error {
  constructor(readonly ask: IbAsk) { super('day-asks') }
}
/** The press stopped on an error that is not a refusal, after the days of `result` were written. */
export class PressAborted extends Error {
  constructor(readonly result: PressResult, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
  }
}

/** Over these a body is refused `invalid-body`. */
export const PRESS_MAX_GROUPS = 200, PRESS_MAX_KEYS = 1000

const bad = (): never => { throw new DomainError('invalid-body') }
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const listOf = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : bad())

/**
 * The press body of D19. A key given twice is refused within `take`, within `delete` and within `keep` across the whole body (a kept row is also a
 * taken one, so `keep` may repeat a `take` key). Missing lists read as empty. Every refusal is `invalid-body`.
 */
export function readPressBody(raw: unknown, strategy: ViewStrategy): PressBody {
  if (!isObject(raw) || !Array.isArray(raw.groups) || raw.groups.length > PRESS_MAX_GROUPS) return bad()
  const seen = { group: new Set<string>(), take: new Set<string>(), delete: new Set<string>(), keep: new Set<string>() }
  let keys = 0
  const once = (set: Set<string>, key: string): void => { if (set.has(key)) bad(); set.add(key) }
  const counted = (n: number): void => { keys += n; if (keys > PRESS_MAX_KEYS) bad() }
  const groups = raw.groups.map((g): PressGroup => {
    if (!isObject(g) || !isIsoDate(g.day) || typeof g.version !== 'string' || !/^[0-9a-f]{16}$/.test(g.version)) return bad()
    const side = strategy === 'ib' ? (g.side === undefined || g.side === null ? null : bad()) : g.side === 'buy' || g.side === 'sell' ? g.side : bad()
    once(seen.group, groupKey(g.day, side))
    const take = listOf(g.take), del = listOf(g.delete), keep = listOf(g.keep)
    counted(take.length + del.length + keep.length)
    let settle: PressGroup['settle'] = null
    if (g.settle !== undefined && g.settle !== null) {
      if (strategy !== 'ib' || !isObject(g.settle) || !Array.isArray(g.settle.filled)) return bad()
      const filled = g.settle.filled as unknown[]
      if (!filled.every((i) => typeof i === 'number' && Number.isInteger(i) && i >= 0) || new Set(filled).size !== filled.length) return bad()
      counted(filled.length)
      settle = { filled: filled as number[] }
    }
    return {
      day: g.day, side, version: g.version,
      take: take.map((t): TakeTick => {
        if (!isObject(t) || typeof t.key !== 'string') return bad()
        if (!(/^L\d+$/.test(t.key) || (strategy === 'mr' && /^C\d+$/.test(t.key)))) return bad()
        if ((t.bucketIdx !== undefined || t.bucketIntent !== undefined) && strategy !== 'mr') return bad()
        if (t.bucketIdx !== undefined && t.bucketIdx !== null && !(typeof t.bucketIdx === 'number' && Number.isInteger(t.bucketIdx) && t.bucketIdx >= 0)) return bad()
        if (t.bucketIntent !== undefined && t.bucketIntent !== null && t.bucketIntent !== 'start' && t.bucketIntent !== 'add') return bad()
        once(seen.take, t.key)
        return {
          key: t.key,
          ...(t.bucketIdx !== undefined ? { bucketIdx: t.bucketIdx as number | null } : {}),
          ...(t.bucketIntent !== undefined ? { bucketIntent: t.bucketIntent as 'start' | 'add' | null } : {}),
        }
      }),
      delete: del.map((k) => { if (typeof k !== 'string' || !/^R\d+$/.test(k)) return bad(); once(seen.delete, k); return k }),
      settle,
      keep: keep.map((k) => { if (typeof k !== 'string' || !/^L\d+$/.test(k)) return bad(); once(seen.keep, k); return k }),
    }
  })
  let accept: PressAccept | null = null
  if (raw.accept !== undefined && raw.accept !== null) {
    if (strategy !== 'ib' || !isObject(raw.accept) || !isIsoDate(raw.accept.day)) return bad()
    const a = readAccept(raw.accept)
    accept = {
      day: raw.accept.day,
      ...(a.acceptCycleEnd !== undefined ? { acceptCycleEnd: a.acceptCycleEnd } : {}),
      ...(a.acceptEarlyLoss ? { acceptEarlyLoss: true } : {}),
      ...(a.rebookLater ? { rebookLater: true } : {}),
    }
  }
  return { groups, accept }
}

/**
 * D22 step 3: the day is stale when a sent group is not among the rebuilt ones, its version differs, or a ticked key (a take, a delete, a keep, an
 * assumed order of `settle.filled` as `A<i>`) is not shown in that group, is greyed, is a keep whose key is not taken, is a `settle` on a group with no assumed head, or is a right box with `notAlone` whose left key is not taken.
 */
export function checkTicks(rebuilt: readonly ViewGroup[], sent: readonly PressGroup[]): void {
  const byKey = new Map(rebuilt.map((g) => [g.key, g]))
  for (const s of sent) {
    const g = byKey.get(groupKey(s.day, s.side))
    if (g === undefined || g.version !== s.version) throw new DayStale()
    const lefts = new Map<string, ViewSide>()
    const rights = new Map<string, { view: ViewSide; leftKey: string | null }>()
    for (const l of g.lines) {
      if (l.left !== null) lefts.set(l.left.key, l.left)
      if (l.right !== null) rights.set(l.right.key, { view: l.right, leftKey: l.left?.key ?? null })
    }
    const taken = new Set(s.take.map((t) => t.key))
    const left = (key: string): void => { const v = lefts.get(key); if (v === undefined || v.disabled !== null) throw new DayStale() }
    for (const t of s.take) left(t.key)
    for (const k of s.keep) { left(k); if (!taken.has(k)) throw new DayStale() }
    if (s.settle !== null && g.assumed === null) throw new DayStale()
    for (const i of s.settle?.filled ?? []) left(`A${i}`)
    for (const k of s.delete) {
      const r = rights.get(k)
      if (r === undefined || r.view.disabled !== null) throw new DayStale()
      if (r.view.notAlone !== null && (r.leftKey === null || !taken.has(r.leftKey))) throw new DayStale()
    }
  }
}

/**
 * The `same` lines a press clears: a waiting row and the booked fill it equals. A `same` line whose left side is greyed for another reason
 * (`cycle-closed`, `ticker-mismatch`, ...) is not cleared, as the web shows and sends it.
 */
export function clearedSameLines(groups: readonly ViewGroup[]): { rowKey: string; fillKey: string }[] {
  return groups.flatMap((g) => g.lines.flatMap((l) => (l.kind === 'same' && l.left !== null && l.left.disabled === 'same' && l.right !== null ? [{ rowKey: l.left.key, fillKey: l.right.key }] : [])))
}

/** The named keys carry their codes; every other ticked key is held by the first named one in `ticked` order (`pending-day-held`). */
export function heldBy(named: ReadonlyMap<string, string>, ticked: readonly string[]): RefusedKey[] {
  const by = ticked.find((k) => named.has(k))
  return ticked.map((key) => {
    const error = named.get(key)
    return error !== undefined ? { key, error } : { key, error: 'pending-day-held', ...(by !== undefined ? { by } : {}) }
  })
}

/**
 * D25: names the line a refused day failed on. Each op's own `parse` first (a `DomainError` names its op with its kind); else the ops are checked
 * as growing prefixes and the last op of the shortest refused prefix is named; with none, every op's key carries `dayCode`. The rest are held.
 */
export function namedByPrefix<Op>(
  ops: readonly Op[], keyOf: (op: Op) => string, parse: ((op: Op) => void) | null, check: (prefix: readonly Op[]) => void, dayCode: string,
): RefusedKey[] {
  const named = new Map<string, string>()
  const attempt = (run: () => void, key: string): boolean => {
    try { run() } catch (e) { if (!(e instanceof DomainError)) throw e; named.set(key, e.kind); return true }
    return false
  }
  if (parse !== null) for (const op of ops) attempt(() => parse(op), keyOf(op))
  if (named.size === 0) {
    for (let k = 1; k <= ops.length; k++) if (attempt(() => check(ops.slice(0, k)), keyOf(ops[k - 1]!))) break
  }
  if (named.size === 0) for (const op of ops) named.set(keyOf(op), dayCode)
  return heldBy(named, ops.map(keyOf))
}

const NO_COUNTS: DayCounts = { booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0 }

/** The id of an `L`, `R` or `C` key. */
export const idOf = (key: string): number => Number(key.slice(1))

/** Buys before sells. */
export const sideRank = (s: PressGroup['side']): number => (s === 'sell' ? 1 : 0)

/** The ticked keys of a day's groups in order: each group's takes, deletes, then its assumed orders (`A<i>`, or `N` for "Nothing filled"). */
export function tickedKeys(groups: readonly PressGroup[]): string[] {
  return groups.flatMap((g) => [
    ...g.take.map((t) => t.key),
    ...g.delete,
    ...(g.settle === null ? [] : g.settle.filled.length === 0 ? ['N'] : g.settle.filled.map((i) => `A${i}`)),
  ])
}

/** A refusal that every ticked key of the day carries as its own code, `code` standing for the day. */
export const refuseAll = (groups: readonly PressGroup[], code: string): DayRefused => new DayRefused(tickedKeys(groups).map((key): RefusedKey => ({ key, error: code })), code)

/** After a day's lock: each capture's drop under its own `try`; a failure is logged and never refuses the written day. */
export async function dropImagesAfterDay(day: string, captureIds: readonly number[], drop: (captureId: number) => Promise<void>): Promise<void> {
  for (const captureId of captureIds) {
    try {
      await drop(captureId)
    } catch (e) {
      console.error('capture image drop failed after a press day:', day, captureId, String(e))
    }
  }
}

/**
 * The day loop (D22): the body's groups by day, oldest first, each day's groups together (buys before sells), one `runDay` call per day.
 * A stale or refused day writes nothing; a `DomainError` that is no refusal of the day refuses it too (its first ticked key carries the code).
 * An ask ends the press. With `stopAfterFailure` every day after a stale, refused or asking day is `not-run`.
 * An error that is not a `DomainError` raises `PressAborted` with the days done before it.
 */
export async function pressDays(
  body: PressBody, runDay: (day: string, groups: PressGroup[]) => Promise<DayCounts>, opts: { stopAfterFailure: boolean },
): Promise<PressResult> {
  const byDay = new Map<string, PressGroup[]>()
  for (const g of body.groups) byDay.set(g.day, [...(byDay.get(g.day) ?? []), g])
  const result: PressResult = { days: [], ask: null }
  let halted = false
  for (const day of [...byDay.keys()].sort()) {
    const groups = byDay.get(day)!.sort((a, b) => sideRank(a.side) - sideRank(b.side))
    const base = { day, groups: groups.map((g) => groupKey(g.day, g.side)) }
    const push = (status: DayStatus, refused: RefusedKey[] = [], error?: string): void => {
      result.days.push({ ...base, ...NO_COUNTS, status, refused, ...(error !== undefined ? { error } : {}) })
    }
    if (halted) { push('not-run'); continue }
    try {
      result.days.push({ ...base, ...(await runDay(day, groups)), status: 'done', refused: [] })
    } catch (e) {
      if (e instanceof DayAsks) {
        result.ask = e.ask
        push('not-run')
        halted = true
        continue
      }
      if (e instanceof DayStale) push('stale', tickedKeys(groups).map((key) => ({ key, error: 'pending-view-changed' })))
      else if (e instanceof DayRefused) push('refused', e.refused, e.error ?? e.refused.find((r) => r.error !== 'pending-day-held')?.error)
      else if (e instanceof DomainError) {
        const keys = tickedKeys(groups)
        push('refused', keys.length === 0 ? [] : heldBy(new Map([[keys[0]!, e.kind]]), keys), e.kind)
      } else throw new PressAborted(result, e)
      halted = opts.stopAfterFailure
    }
  }
  return result
}
