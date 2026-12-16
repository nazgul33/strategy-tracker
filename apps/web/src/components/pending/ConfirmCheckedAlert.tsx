// The popup of a press that did not write everything (spec decision 18): per run the words of a request that failed, or each day that is not
// done, with its status and reason as the result says them, the line a refused day failed on, and why a stale or not-run day was left. The
// days that were written are only counted. One button, "OK"; Escape closes it too. The result and the line alerts stay behind it.
import { useId } from 'react';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';
import { unwritten, type RunAnswer } from './pendingPress';
import { DAY_STATUS, dayText, dayWhy, failedOn } from './pendingResultText';
import { heldByName } from './pendingReviewText';
import { tickId, type TickId } from './pendingTicks';
import type { DayResultWire, RefusedKeyWire, ViewGroupWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

export interface ConfirmCheckedAlertProps {
  results: ReadonlyMap<number, RunAnswer>;
  /** The groups on screen, and the refusals shown on their lines: a refused day's line is named while its alert shows under it. */
  groups: readonly ViewGroupWire[];
  refused: ReadonlyMap<TickId, RefusedKeyWire>;
  errorText: ReviewAdapter['errorText'];
  /** A run as a sentence names it, on a page of several runs. */
  runName?: (runId: number) => string;
  onClose: () => void;
  /** The control focus goes to when the popup closes. */
  returnFocus: () => HTMLElement | null;
}

export function ConfirmCheckedAlert({ results, groups, refused, errorText, runName, onClose, returnFocus }: ConfirmCheckedAlertProps) {
  const t = useT();
  const bodyId = useId();
  const { runs, done } = unwritten(results);

  const lineOf = (runId: number, day: DayResultWire): string | null => {
    const failed = failedOn(day);
    if (failed === null) return null;
    const g = groups.find((other) => other.runId === runId && other.day === day.day && refused.has(tickId(other, failed.key)));
    return g === undefined ? null : heldByName(t, g, groups, failed.key);
  };

  return (
    <Modal title={t('pendingView.alert.title')} onClose={onClose} alert describedBy={bodyId} returnFocus={returnFocus}>
      <div id={bodyId} data-testid="confirmCheckedAlert" className="max-h-[60vh] space-y-3 overflow-y-auto break-words text-sm">
        {runs.map(({ runId, failure, days, askDay }) => {
          const name = runName?.(runId);
          return (
            <section key={runId} data-testid={`confirmCheckedAlertRun-${runId}`} className="space-y-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0">
              {name !== undefined && (
                <h4 data-testid={`confirmCheckedAlertRunName-${runId}`} className="text-[13px] font-semibold">
                  {name}
                </h4>
              )}
              {failure !== null ? (
                <p data-testid={`confirmCheckedAlertRunError-${runId}`} className="whitespace-pre-line text-destructive">
                  {failure}
                </p>
              ) : (
                <ul className="space-y-1.5 tabular-nums">
                  {days.map((day) => {
                    const why = dayWhy(t, day, { line: lineOf(runId, day), asked: day.day === askDay });
                    return (
                      <li key={day.day} data-testid={`confirmCheckedAlertDay-${runId}-${day.day}`} data-status={day.status}>
                        <p className={DAY_STATUS[day.status].className}>
                          <b className="font-semibold">{day.day}</b>: {dayText(t, errorText, day)}
                        </p>
                        {why !== null && (
                          <p data-testid={`confirmCheckedAlertWhy-${runId}-${day.day}`} className="text-xs text-muted-foreground">
                            {why}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
        {done > 0 && (
          <p data-testid="confirmCheckedAlertDone" className="text-xs text-muted-foreground">
            {done === 1 ? t('pendingView.alert.doneOne') : t('pendingView.alert.done', { n: done })}
          </p>
        )}
      </div>
      <div className="pt-3">
        <Button variant="primary" data-testid="confirmCheckedAlertOk" data-autofocus onClick={onClose}>
          {t('pendingView.alert.ok')}
        </Button>
      </div>
    </Modal>
  );
}
