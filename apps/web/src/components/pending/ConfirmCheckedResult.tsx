// What "Confirm checked" did (spec D21, D26, D29): per run, each day done, refused, changed or not run, with its counts; or the words of a
// run whose request failed. A refused day says the reason of the line it failed on, or the day's own code when no line is named.
import { useT } from '../../i18n';
import { isFailure, type RunAnswer } from './pendingPress';
import { DAY_STATUS, dayText } from './pendingResultText';
import type { ReviewAdapter } from './reviewAdapter';

export interface ConfirmCheckedResultProps {
  results: ReadonlyMap<number, RunAnswer>;
  errorText: ReviewAdapter['errorText'];
  /** A run as a sentence names it, on a page of several runs. */
  runName?: (runId: number) => string;
}

export function ConfirmCheckedResult({ results, errorText, runName }: ConfirmCheckedResultProps) {
  const t = useT();
  if (results.size === 0) return null;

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
              <li key={day.day} data-testid={`confirmCheckedDay-${runId}-${day.day}`} data-status={day.status} className={`whitespace-pre-line ${DAY_STATUS[day.status].className}`}>
                {run === undefined ? day.day : `${run} · ${day.day}`}: {dayText(t, errorText, day)}
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}
