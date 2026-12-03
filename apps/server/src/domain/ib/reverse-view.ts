import type { ISODate } from '@st/core'
import type { IbParts } from './load'
import type { IbCycleRow } from './repo-types'
import { rawReverseOn, reverseScheduleOf } from './reverse-change'

export interface IbReverseView {
  /** The threshold on the order day, in tenths, resolved. */
  aboveTenths: number
  /** True when the raw value on that day is null: N − 1. */
  isDefault: boolean
  /** The latest cycle's change dated after the order day, which applies from that day. */
  pending: { from: ISODate; aboveTenths: number; isDefault: boolean } | null
}

/**
 * `ended`: the latest cycle ended with no funds for the next (cycle-ended and not waiting): the run's own value, resolved with the run's
 * splits, which the next cycle opens with, and no pending. Otherwise the latest cycle's schedule on `target` and its row dated after
 * `target`, resolved with the cycle's splits.
 */
export function reverseView(parts: IbParts, cycle: IbCycleRow, target: ISODate, ended: boolean): IbReverseView {
  if (ended) {
    const raw = parts.run.reverseAboveTenths ?? null
    return { aboveTenths: raw ?? (parts.run.splits - 1) * 10, isDefault: raw === null, pending: null }
  }
  const raw = rawReverseOn(reverseScheduleOf(cycle, parts.reverseChanges), target)
  const later = (parts.reverseChanges ?? []).filter((c) => c.cycleId === cycle.id && c.effectiveOn > target)
    .sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))[0]
  return {
    aboveTenths: raw ?? (cycle.splits - 1) * 10,
    isDefault: raw === null,
    pending: later === undefined ? null
      : { from: later.effectiveOn, aboveTenths: later.reverseAboveTenths ?? (cycle.splits - 1) * 10, isDefault: later.reverseAboveTenths === null },
  }
}
