import type { ISODate } from '@st/core'
import { splitAnswerOn } from './ib/splits'
import { cycleAssumes } from './ib/split-cycles-rule'
import type { IbCorrectionRow } from './ib/repo-types'
import type { PendingSplitRow, PriceSplitRow, SplitCalendarRow } from './repo-types'
import type { RunSplitAnswerRow, SplitEventRow, SplitFound } from './run-split-types'
import { applyingSplits, splitReaches, tradingDayOf, type HeldSplit, type SplitHoldRun } from './run-split-hold'
import { near, sameRatio } from './split-calendar'
import type { JumpSeen } from './split-jump'

export type PauseStrategy = 'mr' | 'vr' | 'ib'
/** A split that stops a run: how it was found, and for a jump the two prices. */
export interface OpenSplit extends HeldSplit { found: SplitFound; seen: JumpSeen | null }

/** Everything the rule looks at, read for one run. `pending` and `entries` are the ticker's; `corrections` and `cycle` are an IB run's. */
export interface FindSplit {
  run: SplitHoldRun & { strategy: PauseStrategy }
  today: ISODate
  /** The first day a recorded, pending, due or jumped split may have (`splitHoldFrom`, IB: `splitPauseFrom`); null: none counts. */
  from: ISODate | null
  /** `splitPauseFrom`: a "no split" dated before it counts against a record too. */
  pauseFrom: ISODate | null
  events: SplitEventRow[]
  answers: RunSplitAnswerRow[]
  corrections: IbCorrectionRow[]
  cycle: { startDate: ISODate } | null
  splits: PriceSplitRow[]
  pending: PendingSplitRow[]
  entries: SplitCalendarRow[]
  jump: { effectiveOn: ISODate; seen: JumpSeen } | null
}

interface Candidate extends OpenSplit { /** From one of the run's own open events: preferred over the same finding read now. */ own: boolean }
interface Ratioed { numerator: number | null; denominator: number | null }

const otherRatio = (a: Ratioed, b: Ratioed): boolean =>
  a.numerator !== null && a.denominator !== null && b.numerator !== null && b.denominator !== null
  && !sameRatio({ numerator: a.numerator, denominator: a.denominator }, { numerator: b.numerator, denominator: b.denominator }, 0)

/** The MR or VR run's answer with figures (or the automatic one) within three trading days of `day`. */
export const figuresAnswer = (answers: readonly RunSplitAnswerRow[], day: ISODate): RunSplitAnswerRow | undefined =>
  answers.find((a) => a.kind !== 'none' && near(a.effectiveOn, day))

/** Whether the run has answered with figures: MR and VR by an answer row, IB by a split or manual correction dated on or after the day. */
export const answeredWithFigures = (
  strategy: PauseStrategy, day: ISODate, answers: readonly RunSplitAnswerRow[], corrections: readonly IbCorrectionRow[],
): boolean => strategy === 'ib'
  ? corrections.some((c) => (c.kind === 'split' || c.kind === 'manual') && c.effectiveOn >= day)
  : figuresAnswer(answers, day) !== undefined

/** Whether there is something to answer; when not, Resume is the action. */
export function hasQuestion(
  strategy: PauseStrategy, split: OpenSplit, answers: readonly RunSplitAnswerRow[], corrections: readonly IbCorrectionRow[],
): boolean {
  if (split.found === 'removed') return false
  if (split.found !== 'recorded') return true
  // An IB run counts a record by itself, unless he said "no split" on its day.
  if (strategy === 'ib') return splitAnswerOn(corrections, split.effectiveOn)?.kind === 'none'
  return figuresAnswer(answers, split.effectiveOn) === undefined
}

/** A closed event of a split he removed: the record it names is gone, and the run had counted it. */
const isRemoval = (i: FindSplit, e: SplitEventRow): boolean =>
  e.closedAt !== null && e.found === 'recorded' && e.closedBy !== 'gone' && !i.splits.some((s) => near(s.effectiveOn, e.effectiveOn))
  && (i.run.strategy === 'ib' ? cycleAssumes(i.cycle, e.effectiveOn) : figuresAnswer(i.answers, e.effectiveOn) !== undefined)

function candidates(i: FindSplit): Candidate[] {
  const own: Candidate[] = i.events
    .filter((e) => e.closedAt === null && (e.found === 'jump' || e.found === 'missing' || e.found === 'removed'))
    .map((e) => {
      const removed = e.found === 'removed'
      return {
        effectiveOn: e.effectiveOn, found: e.found, numerator: removed ? e.numerator : null, denominator: removed ? e.denominator : null,
        recorded: false, source: removed ? 'owner' as const : 'prices' as const, seen: e.found === 'jump' ? e.seen : null, own: true,
      }
    })
  const removed: Candidate[] = i.events
    .filter((e) => isRemoval(i, e))
    .map((e) => ({
      effectiveOn: e.effectiveOn, found: 'removed', numerator: e.numerator, denominator: e.denominator, recorded: false, source: 'owner', seen: null, own: false,
    }))
  const recordedAndDue: Candidate[] = applyingSplits({ run: i.run, holdFrom: i.from, today: i.today, entries: i.entries, splits: i.splits })
    .map((s) => ({ ...s, found: s.source === 'calendar' ? 'due' : 'recorded', seen: null, own: false }))
  const reaches = (day: ISODate) => i.from !== null && day <= i.today && splitReaches(day, i.from, i.run.createdAt)
  const pending: Candidate[] = i.pending
    .map((p) => ({ ...p, effectiveOn: tradingDayOf(p.effectiveOn) }))
    .filter((p) => reaches(p.effectiveOn))
    .map((p) => ({
      effectiveOn: p.effectiveOn, found: 'pending', numerator: p.numerator, denominator: p.denominator, recorded: false, source: 'pending', seen: null, own: false,
    }))
  const jumped: Candidate[] = i.jump === null || !reaches(i.jump.effectiveOn) ? [] : [{
    effectiveOn: i.jump.effectiveOn, found: 'jump', numerator: null, denominator: null, recorded: false, source: 'prices', seen: i.jump.seen, own: false,
  }]
  return [...own, ...recordedAndDue, ...pending, ...jumped, ...removed]
}

/** Which of the findings of one split speaks for it (lowest first). */
function rank(i: FindSplit, c: Candidate): number {
  switch (c.found) {
    case 'recorded': return 0
    // An answer that still stands on a removed split goes first; without one, an entry or a pending row that still stands does.
    case 'removed': return i.run.strategy !== 'ib' && figuresAnswer(i.answers, c.effectiveOn) !== undefined ? 1 : 4
    case 'pending': return 2
    case 'due': return 3
    case 'jump': return 5
    case 'missing': return 6
  }
}

/** Whether the split is closed for the run; `events` are the run's events of this split. */
function isClosed(i: FindSplit, split: OpenSplit, events: readonly SplitEventRow[]): boolean {
  const recorded = split.found === 'recorded'
  const removed = split.found === 'removed'
  // Resumed. A resume of the split says nothing about its removal, and a record that replaces a removed split or changes its ratio is new.
  const resumed = events.some((e) => e.closedBy === 'resumed' && (!removed || e.found === 'removed') && !isRemoval(i, e)
    && !(recorded && (e.found === 'removed' || otherRatio(split, e))))
  if (resumed) return true
  if (!removed && answeredWithFigures(i.run.strategy, split.effectiveOn, i.answers, i.corrections)) {
    // A record stands open over an answer while an event of the run is open, and when it was entered again after a removal (MR and VR: only with another ratio).
    const answer = figuresAnswer(i.answers, split.effectiveOn)
    const again = recorded && (events.some((e) => e.closedAt === null)
      || (events.some((e) => e.found === 'removed') && (i.run.strategy === 'ib' || (answer !== undefined && otherRatio(split, answer)))))
    if (!again) return true
  }
  const denial = i.run.strategy === 'ib'
    ? i.corrections.find((c) => c.kind === 'none' && (recorded ? splitAnswerOn(i.corrections, split.effectiveOn)?.id === c.id : near(c.effectiveOn, split.effectiveOn)))
    : i.answers.find((a) => a.kind === 'none' && near(a.effectiveOn, split.effectiveOn))
  if (denial === undefined) return false
  // Once there is a record, a "no split" counts only if he gave or confirmed it after that.
  return !recorded || events.some((e) => e.closedAt !== null && e.closedBy !== 'gone' && e.found === 'recorded')
    || (i.pauseFrom !== null && denial.effectiveOn < i.pauseFrom)
}

/**
 * The run's events of the split whose first finding is of `first`: those within three trading days of it. The one rule for what is read of a split
 * here and for which event a close of that split writes.
 */
export const eventsOfSplit = (events: readonly SplitEventRow[], first: ISODate): SplitEventRow[] => events.filter((e) => near(first, e.effectiveOn))

/** The split of `findOpenSplit`, with `first`, the day of the first finding of it (`eventsOfSplit`). */
export function findOpenGroup(i: FindSplit, wanted: (split: OpenSplit) => boolean = () => true): { split: OpenSplit; first: ISODate } | null {
  if (i.run.status === 'closed') return null
  const groups: Candidate[][] = []
  for (const c of candidates(i).sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0))) {
    const group = groups.at(-1)
    if (group !== undefined && near(group[0]!.effectiveOn, c.effectiveOn)) group.push(c)
    else groups.push([c])
  }
  for (const group of groups) {
    const { own: _own, ...split } = [...group].sort((a, b) => rank(i, a) - rank(i, b) || Number(b.own) - Number(a.own))[0]!
    const first = group[0]!.effectiveOn
    if (!isClosed(i, split, eventsOfSplit(i.events, first)) && wanted(split)) return { split, first }
  }
  return null
}

/**
 * The oldest split that is not closed for the run, and that `wanted` takes; null when there is none, and for a closed run. Findings within three
 * trading days of the first are one split.
 */
export function findOpenSplit(i: FindSplit, wanted?: (split: OpenSplit) => boolean): OpenSplit | null {
  return findOpenGroup(i, wanted)?.split ?? null
}
