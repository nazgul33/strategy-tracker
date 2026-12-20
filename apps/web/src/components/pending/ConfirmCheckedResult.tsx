// What "Confirm checked" did (spec D21, D26, D29): per run, each day done, refused, changed or not run, with its counts; or the words of a
// run whose request failed; a later press that failed shows under the run's days. A refused day says the reason of the line it failed on, or the
// day's own code when no line is named. "Dismiss" (when `onDismiss` is given) forgets the result; it waits while a press runs.
import { Fragment, type Ref } from 'react';
import { useT } from '../../i18n';
import { Button } from '../ui';
import { isFailure, type RunAnswer } from './pendingPress';
import { DAY_STATUS, dayText } from './pendingResultText';
import type { ReviewAdapter } from './reviewAdapter';

export interface ConfirmCheckedResultProps {
  results: ReadonlyMap<number, RunAnswer>;
  errorText: ReviewAdapter['errorText'];
  /** A run as a sentence names it, on a page of several runs. */
  runName?: (runId: number) => string;
  /** Forgets the result; absent, no Dismiss button. */
  onDismiss?: () => void;
  /** A press runs: Dismiss waits. */
  busy?: boolean;
  /** The box itself, for whoever hands focus to it. */
  boxRef?: Ref<HTMLDivElement>;
}

export function ConfirmCheckedResult({ results, errorText, runName, onDismiss, busy, boxRef }: ConfirmCheckedResultProps) {
  const t = useT();
  if (results.size === 0) return null;

  return (
    <div ref={boxRef} tabIndex={-1} role="status" data-testid="confirmCheckedResult" className="mx-3 my-2 space-y-1 rounded-md bg-muted px-2 py-1.5 text-sm outline-none">
      {onDismiss !== undefined && (
        <Button data-testid="confirmCheckedDismiss" className="float-right ml-2 px-2 py-0.5 text-xs" disabled={busy} onClick={onDismiss}>
          {t('dismiss')}
        </Button>
      )}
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
          <Fragment key={runId}>
            <ul className="tabular-nums">
              {answer.days.map((day) => (
                <li key={day.day} data-testid={`confirmCheckedDay-${runId}-${day.day}`} data-status={day.status} className={`whitespace-pre-line ${DAY_STATUS[day.status].className}`}>
                  {run === undefined ? day.day : `${run} · ${day.day}`}: {dayText(t, errorText, day)}
                </li>
              ))}
            </ul>
            {answer.failure !== undefined && (
              <p data-testid={`confirmCheckedRunError-${runId}`} className="whitespace-pre-line text-destructive">
                {run === undefined ? answer.failure : `${run}: ${answer.failure}`}
              </p>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
