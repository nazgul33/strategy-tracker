import type { ISODate } from '@st/core'
import type { IbReverseSchedule } from '@st/strategies/infinite-buying'
import type { IbParts } from './load'
import type { IbCycleRow, IbReverseChangeRow, IbReverseRewrite, NewIbReverseChange } from './repo-types'

/**
 * The cycle's reverse schedule: the threshold and price trigger it opened with and its own change rows, in the order given
 * (`ibReverseChangeRepo.listForRun`: ascending day within a cycle). Undefined when the cycle opened with no threshold (null or absent) and
 * no price trigger and no row of `changes` is its own, so that a default cycle's params carry no `reverse` key.
 */
export function reverseScheduleOf(cycle: IbCycleRow, changes: readonly IbReverseChangeRow[] | undefined): IbReverseSchedule | undefined {
  const own = (changes ?? []).filter((c) => c.cycleId === cycle.id)
  const openTenths = cycle.reverseAboveTenths ?? null
  const openOnPrice = cycle.reverseOnPrice ?? false
  if (openTenths === null && !openOnPrice && own.length === 0) return undefined
  return { openTenths, openOnPrice, changes: own.map((c) => ({ from: c.effectiveOn, tenths: c.reverseAboveTenths, onPrice: c.reverseOnPrice })) }
}

/** The raw value on `day`: the last change dated on or before it, else openTenths; null (N − 1) with no schedule. */
export function rawReverseOn(schedule: IbReverseSchedule | undefined, day: ISODate): number | null {
  let tenths = schedule?.openTenths ?? null
  for (const c of schedule?.changes ?? []) if (c.from <= day) tenths = c.tenths
  return tenths
}

/** The tenths a raw value stands for: null is N − 1 (the one place that says so). */
export const resolveTenths = (raw: number | null, splits: number): number => raw ?? (splits - 1) * 10

/** The raw box on `day`: the last change dated on or before it, else openOnPrice; false with no schedule. */
export function rawOnPriceOn(schedule: IbReverseSchedule | undefined, day: ISODate): boolean {
  let onPrice = schedule?.openOnPrice ?? false
  for (const c of schedule?.changes ?? []) if (c.from <= day) onPrice = c.onPrice
  return onPrice
}

/** The keys a save carries; a present key is carried (tenths null: N − 1). */
export interface IbReverseCarried { tenths?: number | null; onPrice?: boolean }

/**
 * The cycle's rows dated on or after `day` after a save that carries `carried` from `day`, or null when nothing changes. The first row is
 * `day`'s: the raw values that apply on `day` with the carried keys overwritten. Each later row of the cycle has the carried keys
 * overwritten too and is dropped when it equals the row kept before it; two rows are equal when their resolved tenths and their box are.
 * Null when the first row equals what applies on `day` and the cycle has no row after `day`.
 */
export function withChange(parts: IbParts, cycle: IbCycleRow, day: ISODate, carried: IbReverseCarried): NewIbReverseChange[] | null {
  const own = (parts.reverseChanges ?? []).filter((c) => c.cycleId === cycle.id).sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))
  const schedule = reverseScheduleOf(cycle, parts.reverseChanges)
  const row = (effectiveOn: ISODate, tenths: number | null, onPrice: boolean): NewIbReverseChange =>
    ({ runId: cycle.runId, cycleId: cycle.id, effectiveOn, reverseAboveTenths: carried.tenths !== undefined ? carried.tenths : tenths, reverseOnPrice: carried.onPrice ?? onPrice })
  const same = (a: NewIbReverseChange, b: NewIbReverseChange) =>
    resolveTenths(a.reverseAboveTenths, cycle.splits) === resolveTenths(b.reverseAboveTenths, cycle.splits) && a.reverseOnPrice === b.reverseOnPrice
  const applies: NewIbReverseChange = {
    runId: cycle.runId, cycleId: cycle.id, effectiveOn: day, reverseAboveTenths: rawReverseOn(schedule, day), reverseOnPrice: rawOnPriceOn(schedule, day),
  }
  const head = row(day, applies.reverseAboveTenths, applies.reverseOnPrice)
  const later = own.filter((c) => c.effectiveOn > day)
  if (same(head, applies) && later.length === 0) return null
  const rows = [head]
  for (const c of later) {
    const next = row(c.effectiveOn, c.reverseAboveTenths, c.reverseOnPrice)
    if (!same(next, rows[rows.length - 1]!)) rows.push(next)
  }
  return rows
}

/**
 * The change rows after cycle `fromCycleId` is deleted. Its rows move to `toCycleId` (ids, days, values, createdAt kept) after the rows of
 * `toCycleId` dated on or after the oldest moved day are dropped; with `toCycleId` null they are dropped. Other rows as given.
 * Ordered by cycle id, then day, then id (`listForRun`'s order).
 */
export function carryReverseChanges(changes: readonly IbReverseChangeRow[], fromCycleId: number, toCycleId: number | null): IbReverseChangeRow[] {
  const moved = changes.filter((c) => c.cycleId === fromCycleId)
  const oldest = moved.reduce<ISODate | null>((day, c) => (day === null || c.effectiveOn < day ? c.effectiveOn : day), null)
  const kept = changes.filter((c) => c.cycleId !== fromCycleId && (oldest === null || c.cycleId !== toCycleId || c.effectiveOn < oldest))
  const carried = toCycleId === null ? [] : moved.map((c) => ({ ...c, cycleId: toCycleId }))
  return [...kept, ...carried].sort((a, b) => a.cycleId - b.cycleId || (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0) || a.id - b.id)
}

/** The parts with the rewrite's cycle's rows dated on or after `rewrite.from` replaced by `rewrite.rows` (id 0, createdAt ''). */
export function partsWith(parts: IbParts, rewrite: IbReverseRewrite): IbParts {
  const kept = (parts.reverseChanges ?? []).filter((c) => c.cycleId !== rewrite.cycleId || c.effectiveOn < rewrite.from)
  return { ...parts, reverseChanges: [...kept, ...rewrite.rows.map((r) => ({ ...r, id: 0, createdAt: '' }))] }
}
