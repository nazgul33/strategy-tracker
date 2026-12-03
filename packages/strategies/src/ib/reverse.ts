import type { ISODate } from '@st/core'
import type { IbCycleParams, IbSplits } from './types'

export interface IbReverseChange { from: ISODate; tenths: number | null }
/** `openTenths`: the value the cycle opened with; `changes`: ascending `from`, at most one per day. null = N − 1. */
export interface IbReverseSchedule { openTenths: number | null; changes: readonly IbReverseChange[] }

/** The tenths that apply to `morning`: the last change with from <= morning, else openTenths; null resolves to (splits − 1) × 10. */
export function reverseAboveOn(cycle: Pick<IbCycleParams, 'splits' | 'reverse'>, morning: ISODate): number {
  let tenths = cycle.reverse?.openTenths ?? null
  for (const c of cycle.reverse?.changes ?? []) {
    if (c.from <= morning) tenths = c.tenths
  }
  return tenths ?? (cycle.splits - 1) * 10
}

/** 5 × splits <= tenths <= 10 × splits − 1, and an integer. */
export function reverseFits(tenths: number, splits: IbSplits): boolean {
  return Number.isInteger(tenths) && tenths >= 5 * splits && tenths <= 10 * splits - 1
}

/** 175 -> '17.5', 190 -> '19.0'. */
export function tenthsText(tenths: number): string {
  return `${Math.floor(tenths / 10)}.${tenths % 10}`
}

/** The schedule with `tenths` fixed for `morning`: the changes before it kept, those on or after it replaced by one change on it. */
export function scheduleFixedOn(s: IbReverseSchedule | undefined, morning: ISODate, tenths: number): IbReverseSchedule {
  const kept = (s?.changes ?? []).filter((c) => c.from < morning)
  return { openTenths: s?.openTenths ?? null, changes: [...kept, { from: morning, tenths }] }
}
