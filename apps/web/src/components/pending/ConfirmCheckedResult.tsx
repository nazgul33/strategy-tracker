// What "Confirm checked" did (spec D21, D26, D29): per run, each day done, refused, changed or not run, with its counts; or the words of a
// run whose request failed. A refused day says the reason of the line it failed on, or the day's own code when no line is named.
import { useT } from '../../i18n';
import { isFailure, type RunAnswer } from './pendingPress';
import type { DayResultWire, DayStatusWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

const STATUS: Record<DayStatusWire, { key: string; className: string }> = {
  done: { key: 'pendingView.result.done', className: '' },
  refused: { key: 'pendingView.result.refused', className: 'text-destructive' },
  stale: { key: 'pendingView.result.stale', className: 'text-warning' },
  'not-run': { key: 'pendingView.result.notRun', className: 'text-muted-foreground' },
};
const COUNTS = ['booked', 'deleted', 'cleared', 'applied'] as const;

export interface ConfirmCheckedResultProps {
  results: ReadonlyMap<number, RunAnswer>;
  errorText: ReviewAdapter['errorText'];
  /** A run as a sentence names it, on a page of several runs. */
  runName?: (runId: number) => string;
}

export function ConfirmCheckedResult({ results, errorText, runName }: ConfirmCheckedResultProps) {
  const t = useT();
  if (results.size === 0) return null;

  const reasonOf = (day: DayResultWire): string | null => {
    if (day.status !== 'refused') return null;
    const named = day.refused.find((r) => r.error !== 'pending-day-held');
    if (named !== undefined) return errorText(named.error, named);
    return day.error === undefined ? null : errorText(day.error, { key: '', error: day.error });
  };
  const dayText = (day: DayResultWire): string =>
    [
      t(STATUS[day.status].key),
      ...COUNTS.filter((name) => day[name] > 0).map((name) => t(`pendingView.result.${name}`, { n: day[name] })),
      ...(day.settled > 0 ? [t('pendingView.result.settled')] : []),
      ...[reasonOf(day)].filter((reason): reason is string => reason !== null),
    ].join(' · ');

  return (
    <div role="status" data-testid="confirmCheckedResult" className="mx-3 my-2 space-y-1 rounded-md bg-muted px-2 py-1.5 text-sm">
      {[...results].map(([runId, answer]) => {
        const run = runName?.(runId);
        if (isFailure(answer)) {
          return (
            <p key={runId} data-testid={`confirmCheckedRunError-${runId}`} className="whitespace-pre-line text-destructive">
              {run === undefined ? answer.error : `${run}: ${answer.error}`}
            </p>
          );
        }
        return (
          <ul key={runId} className="tabular-nums">
            {answer.days.map((day) => (
              <li key={day.day} data-testid={`confirmCheckedDay-${runId}-${day.day}`} data-status={day.status} className={STATUS[day.status].className}>
                {run === undefined ? day.day : `${run} · ${day.day}`}: {dayText(day)}
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}
