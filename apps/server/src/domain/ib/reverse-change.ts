import type { ISODate } from '@st/core'
import { reverseAboveOn, type IbReverseSchedule } from '@st/strategies/infinite-buying'
import type { IbParts } from './load'
import type { IbCycleRow, IbReverseChangeRow, NewIbReverseChange } from './repo-types'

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

/**
 * The row to write so that `tenths` applies from `day` in `cycle`, or null when the resolved value on `day` is already `tenths`
 * and the cycle has no row after `day`.
 */
export function changeToWrite(parts: IbParts, cycle: IbCycleRow, day: ISODate, tenths: number | null): NewIbReverseChange | null {
  const reverse = reverseScheduleOf(cycle, parts.reverseChanges)
  const applies = reverseAboveOn({ splits: cycle.splits, ...(reverse === undefined ? {} : { reverse }) }, day)
  const laterRow = (parts.reverseChanges ?? []).some((c) => c.cycleId === cycle.id && c.effectiveOn > day)
  if (applies === (tenths ?? (cycle.splits - 1) * 10) && !laterRow) return null
  // Interim (replaced when the price-trigger box is saved): the box that applies on `day` stays as it is.
  const own = (parts.reverseChanges ?? []).filter((c) => c.cycleId === cycle.id && c.effectiveOn <= day)
  const onPrice = own.length === 0 ? (cycle.reverseOnPrice ?? false) : own[own.length - 1]!.reverseOnPrice
  return { runId: cycle.runId, cycleId: cycle.id, effectiveOn: day, reverseAboveTenths: tenths, reverseOnPrice: onPrice }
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

/** The parts as they would be after `change` is written (the cycle's rows after its day dropped, its day's row replaced). */
export function withChange(parts: IbParts, change: NewIbReverseChange): IbParts {
  const kept = (parts.reverseChanges ?? []).filter((c) => c.cycleId !== change.cycleId || c.effectiveOn < change.effectiveOn)
  return { ...parts, reverseChanges: [...kept, { ...change, id: 0, createdAt: '' }] }
}
