// The words of a press's result (spec D21, decision 18), as the inline result and the popup both say them: a day's status, its counts and
// a refused day's reason; what the popup adds under a day that was not written; and what the popup shows, taken as the press ends. Pure: no
// React, no I/O.
import type { Translate } from '../../errortext';
import { unwritten, type AskEnd, type RunAnswer, type UnwrittenRun } from './pendingPress';
import { heldByName } from './pendingReviewText';
import { tickId, type TickId } from './pendingTicks';
import type { DayResultWire, DayStatusWire, RefusedKeyWire, ViewGroupWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

/** A day's status as the result words and colours it. */
export const DAY_STATUS: Record<DayStatusWire, { key: string; className: string }> = {
  done: { key: 'pendingView.result.done', className: '' },
  refused: { key: 'pendingView.result.refused', className: 'text-destructive' },
  stale: { key: 'pendingView.result.stale', className: 'text-warning' },
  'not-run': { key: 'pendingView.result.notRun', className: 'text-muted-foreground' },
};
const COUNTS = ['booked', 'deleted', 'cleared', 'applied'] as const;

/** The key a refused day failed on: the refused one that no other key holds. Null for a day that is not refused, or that names no line. */
export const failedOn = (day: DayResultWire): RefusedKeyWire | null =>
  day.status === 'refused' ? (day.refused.find((r) => r.error !== 'pending-day-held') ?? null) : null;

function reasonOf(errorText: ReviewAdapter['errorText'], day: DayResultWire): string | null {
  if (day.status !== 'refused') return null;
  const named = failedOn(day);
  if (named !== null) return errorText(named.error, named);
  return day.error === undefined ? null : errorText(day.error, { key: '', error: day.error });
}

/** A day of the result: its status, the counts that are not 0, and a refused day's reason (of the line it failed on, else the day's own code). */
export function dayText(t: Translate, errorText: ReviewAdapter['errorText'], day: DayResultWire): string {
  return [
    t(DAY_STATUS[day.status].key),
    ...COUNTS.filter((name) => day[name] > 0).map((name) => t(`pendingView.result.${name}`, { n: day[name] })),
    ...(day.settled > 0 ? [t('pendingView.result.settled')] : []),
    ...[reasonOf(errorText, day)].filter((reason): reason is string => reason !== null),
  ].join(' · ');
}

/**
 * What the popup says under a day that was not written. A refused day: the line it failed on (`line`, null when none is named). A stale day:
 * the page was read again. A day not run: an earlier day of its run stopped; on the day of the run's question, that the question could not
 * be asked, or that the day read differently by then (the stale words), or nothing when nothing says how the question ended.
 */
export function dayWhy(t: Translate, day: DayResultWire, line: string | null, run: Pick<UnwrittenRun, 'askDay' | 'askEnd'>): string | null {
  if (day.status === 'refused') return line === null ? null : t('pendingView.alert.line', { line });
  if (day.status === 'stale') return t('pendingView.alert.stale');
  if (day.status !== 'not-run') return null;
  if (day.day !== run.askDay) return t('pendingView.alert.notRun');
  if (run.askEnd?.how === 'failed') return t('pendingView.alert.askFailed', { error: run.askEnd.error });
  return run.askEnd?.how === 'changed' ? t('pendingView.alert.stale') : null;
}

/** What the popup shows, taken when the press ended: a read that lands while it is open changes none of it. `lines`: by `<runId>:<day>`. */
export interface PressAlert { runs: UnwrittenRun[]; done: number; lines: ReadonlyMap<string, string> }
export const alertLineKey = (runId: number, day: string): string => `${runId}:${day}`;

/**
 * The popup of a press, or null when it left nothing unwritten (a cancelled question aside, see `unwritten`). A refused day's line is named
 * from the groups on screen, and only while its alert shows under it (`refused`, from `refusedShown`).
 */
export function pressAlert(
  t: Translate,
  answers: ReadonlyMap<number, RunAnswer>,
  ends: ReadonlyMap<number, AskEnd>,
  groups: readonly ViewGroupWire[],
  refused: ReadonlyMap<TickId, RefusedKeyWire>,
): PressAlert | null {
  const { runs, done } = unwritten(answers, ends);
  if (runs.length === 0) return null;
  const lines = new Map<string, string>();
  for (const { runId, days } of runs) {
    for (const day of days) {
      const failed = failedOn(day);
      if (failed === null) continue;
      const g = groups.find((other) => other.runId === runId && other.day === day.day && refused.has(tickId(other, failed.key)));
      const name = g === undefined ? null : heldByName(t, g, groups, failed.key);
      if (name !== null) lines.set(alertLineKey(runId, day.day), name);
    }
  }
  return { runs, done, lines };
}
