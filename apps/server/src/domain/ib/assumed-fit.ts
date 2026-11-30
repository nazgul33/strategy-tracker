import type { ISODate } from '@st/core'
import { ibBookIssue, ibBooks, type IbCorrection, type IbCycleParams, type IbFill } from '@st/strategies/infinite-buying'

/** The booked entries of a cycle: every booked fill and every correction, whatever their dates. */
export interface IbBookedEntries { cycle: IbCycleParams; fills: readonly IbFill[]; corrections: readonly IbCorrection[] }
/** An assumed day's fills, as candidates to count. */
export interface IbFitDay { date: ISODate; fills: readonly IbFill[] }

/** As a write is judged: no negative shares or cash at the end of any day, and figures the books can count. */
function fits(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): boolean {
  try {
    if (ibBookIssue(cycle, fills, corrections) !== null) return false
    ibBooks(cycle, fills, corrections)
    return true
  } catch (e) {
    if (e instanceof RangeError) return false
    throw e
  }
}

const wholeOf = (booked: IbBookedEntries, counted: readonly IbFitDay[]): IbFill[] => [...booked.fills, ...counted.flatMap((d) => d.fills)]

/** The first date at whose end the books fail: the first, ascending, for which the entries dated on or before it do not fit. Null when there is none. */
function firstFailure(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): ISODate | null {
  const dates = [...new Set([...fills.map((f) => f.filledOn), ...corrections.map((c) => c.effectiveOn)])].sort()
  return dates.find((d) => !fits(cycle, fills.filter((f) => f.filledOn <= d), corrections.filter((c) => c.effectiveOn <= d))) ?? null
}

/**
 * The days whose assumed fills do not count (`misfit`), given the days that have fills, oldest first.
 * The books are judged whole: the booked entries plus the fills of every day. While they do not fit, the newest day still counted that is
 * dated on or before the first failing date gives way; when no such day is left, the booked entries alone fail there and no more is dropped.
 * Then each dropped day, oldest first, counts again when the whole books fit with it: the day that gives way is picked by its date, so a day
 * that was not the cause can be dropped on the way to the one that was.
 * So whenever the booked entries alone fit, the booked entries with the fills that count fit too; and when everything fits together every
 * day counts, also a day whose fill carries a later booked entry.
 */
export function daysThatGiveWay(booked: IbBookedEntries, days: readonly IbFitDay[]): Set<ISODate> {
  const fitWith = (counted: readonly IbFitDay[]): boolean => fits(booked.cycle, wholeOf(booked, counted), booked.corrections)
  let counted = [...days]
  while (!fitWith(counted)) {
    const failsOn = firstFailure(booked.cycle, wholeOf(booked, counted), booked.corrections)
    const victim = failsOn === null ? undefined : counted.findLast((d) => d.date <= failsOn)
    if (victim === undefined) break
    counted = counted.filter((d) => d !== victim)
  }
  for (const day of days) {
    if (counted.includes(day)) continue
    const withDay = days.filter((d) => d === day || counted.includes(d))
    if (fitWith(withDay)) counted = withDay
  }
  return new Set(days.filter((d) => !counted.includes(d)).map((d) => d.date))
}
