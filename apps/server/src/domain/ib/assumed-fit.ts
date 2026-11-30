import type { ISODate } from '@st/core'
import { ibBookIssue, ibBooks, type IbCorrection, type IbCycleParams, type IbFill } from '@st/strategies/infinite-buying'

/** The booked entries of a cycle: every booked fill and every correction, whatever their dates. */
export interface IbBookedEntries { cycle: IbCycleParams; fills: readonly IbFill[]; corrections: readonly IbCorrection[] }
/** An assumed day's fills, as candidates to count. */
export interface IbFitDay { date: ISODate; fills: readonly IbFill[] }

export type IbBookFault = 'negative-shares' | 'negative-cash' | 'too-large'

/**
 * What is wrong with a set of entries, null when they fit: negative shares or cash at the end of a day, or figures the books cannot count.
 * The one judgement behind a write's books check (`checkBooks`) and the fit of the assumed days, so the two cannot drift apart.
 */
export function bookFault(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): IbBookFault | null {
  try {
    const issue = ibBookIssue(cycle, fills, corrections)
    if (issue !== null) return issue
    ibBooks(cycle, fills, corrections)
    return null
  } catch (e) {
    if (e instanceof RangeError) return 'too-large'
    throw e
  }
}

const fits = (cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): boolean => bookFault(cycle, fills, corrections) === null

const wholeOf = (booked: IbBookedEntries, counted: readonly IbFitDay[]): IbFill[] => [...booked.fills, ...counted.flatMap((d) => d.fills)]

/**
 * The first date at whose end the books fail: the first, ascending, for which the entries dated on or before it do not fit. Null when there is none.
 * Each prefix is judged with the range check included, so the date named can be one whose end state is only out of the range the books can
 * count while later entries bring it back.
 */
function firstFailure(cycle: IbCycleParams, fills: readonly IbFill[], corrections: readonly IbCorrection[]): ISODate | null {
  const dates = [...new Set([...fills.map((f) => f.filledOn), ...corrections.map((c) => c.effectiveOn)])].sort()
  return dates.find((d) => !fits(cycle, fills.filter((f) => f.filledOn <= d), corrections.filter((c) => c.effectiveOn <= d))) ?? null
}

/**
 * The days whose assumed fills do not count (`misfit`), given the days that have fills, oldest first.
 * The books are judged whole: the booked entries plus the fills of every day. While they do not fit, the newest day still counted that is
 * dated on or before the first failing date gives way; when no such day is left, the booked entries alone fail there and no more is dropped.
 * Then each dropped day, oldest first, counts again when the whole books fit with it: the day that gives way is picked by its date, so a day
 * that was not the cause can be dropped on the way to the one that was. That pass is repeated until one brings no day back: a day can fit
 * only once a later day is back (a sell that needs a later buy to leave enough for a booked sell after both). Every pass but the last
 * brings at least one day back, so the passes end; and at the end no dropped day fits with the days that count.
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
  for (let broughtBack = true; broughtBack;) {
    broughtBack = false
    for (const day of days) {
      if (counted.includes(day)) continue
      const withDay = days.filter((d) => d === day || counted.includes(d))
      if (!fitWith(withDay)) continue
      counted = withDay
      broughtBack = true
    }
  }
  return new Set(days.filter((d) => !counted.includes(d)).map((d) => d.date))
}
