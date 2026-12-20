// The popup of a press that did not write everything (spec decision 18): per run each day that is not done, with its status and reason as the
// result says them, the line a refused day failed on, and why a stale or not-run day was left, and, under them, the words of a request that
// failed. The days that were written are only counted, and a question the owner cancelled is not in it. It shows the press as it ended
// (`PressAlert`).
// One button, "OK"; Escape closes it too. The result and the line alerts stay behind it.
import { useId } from 'react';
import { useT } from '../../i18n';
import { Button, Modal } from '../ui';
import { DAY_STATUS, alertLineKey, dayText, dayWhy, type PressAlert } from './pendingResultText';
import type { ReviewAdapter } from './reviewAdapter';

export interface ConfirmCheckedAlertProps {
  /** What the press left unwritten, as it was when the press ended. */
  alert: PressAlert;
  errorText: ReviewAdapter['errorText'];
  /** A run as a sentence names it, on a page of several runs. */
  runName?: (runId: number) => string;
  onClose: () => void;
  /** The control focus goes to when the popup closes. */
  returnFocus: () => HTMLElement | null;
}

export function ConfirmCheckedAlert({ alert: { runs, done, lines }, errorText, runName, onClose, returnFocus }: ConfirmCheckedAlertProps) {
  const t = useT();
  const bodyId = useId();

  return (
    <Modal title={t('pendingView.alert.title')} onClose={onClose} alert describedBy={bodyId} returnFocus={returnFocus}>
      <div id={bodyId} data-testid="confirmCheckedAlert" className="max-h-[60vh] space-y-3 overflow-y-auto break-words text-sm">
        {runs.map((run) => {
          const { runId, failure, days } = run;
          const name = runName?.(runId);
          return (
            <section key={runId} data-testid={`confirmCheckedAlertRun-${runId}`} className="space-y-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0">
              {name !== undefined && (
                <h4 data-testid={`confirmCheckedAlertRunName-${runId}`} className="text-[13px] font-semibold">
                  {name}
                </h4>
              )}
              {days.length > 0 && (
                <ul className="space-y-1.5 tabular-nums">
                  {days.map((day) => {
                    const why = dayWhy(t, day, lines.get(alertLineKey(runId, day.day)) ?? null, run);
                    return (
                      <li key={day.day} data-testid={`confirmCheckedAlertDay-${runId}-${day.day}`} data-status={day.status}>
                        <p className={`whitespace-pre-line ${DAY_STATUS[day.status].className}`}>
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
              {failure !== null && (
                <p data-testid={`confirmCheckedAlertRunError-${runId}`} className="whitespace-pre-line text-destructive">
                  {failure}
                </p>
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
