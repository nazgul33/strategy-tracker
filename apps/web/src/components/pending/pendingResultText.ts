// The words of a press's result (spec D21, decision 18), as the inline result and the popup both say them: a day's status, its counts and
// a refused day's reason; and what the popup adds under a day that was not written. Pure: no React, no I/O.
import type { Translate } from '../../errortext';
import type { DayResultWire, DayStatusWire, RefusedKeyWire } from './pendingViewTypes';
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
 * What the popup says under a day that was not written. A refused day: the line it failed on (`line`, null when none can be named). A stale
 * day: the page was read again. A day not run: an earlier day of its run stopped, or, on the day of a question (`asked`), the question was
 * not accepted.
 */
export function dayWhy(t: Translate, day: DayResultWire, about: { line: string | null; asked: boolean }): string | null {
  if (day.status === 'refused') return about.line === null ? null : t('pendingView.alert.line', { line: about.line });
  if (day.status === 'stale') return t('pendingView.alert.stale');
  if (day.status === 'not-run') return t(about.asked ? 'pendingView.alert.asked' : 'pendingView.alert.notRun');
  return null;
}
