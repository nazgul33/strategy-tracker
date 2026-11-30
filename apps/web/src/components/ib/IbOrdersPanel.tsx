// "Orders for <date>": the day's orders (or why there are none), their warnings and explanation, and the Resend and
// Save-to-log buttons.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbRunDetailDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, EmptyNote, ErrorNote, SectionTitle } from '../ui';
import { IbExplain } from './IbExplain';
import { IbOrderTable } from './IbOrderTable';
import { blockedText, warningText } from './ibText';

export interface IbOrdersPanelProps {
  detail: IbRunDetailDto;
  /** A resend logged a row: the page re-reads, so the note about the sent orders is up to date. */
  onChanged: () => void;
}

export function IbOrdersPanel({ detail, onChanged }: IbOrdersPanelProps) {
  const t = useT();
  const { plan } = detail;
  const runId = detail.run.id;
  const [busy, setBusy] = useState<'send' | 'save' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async (sendNow: boolean) => {
    setBusy(sendNow ? 'send' : 'save');
    setNote(null);
    setError(null);
    try {
      const res = await ibApi.resend(runId, sendNow);
      setNote(t(res.sent ? 'ib.resendSent' : sendNow ? 'ib.resendNoSend' : 'ib.resendSaved', { id: res.logId }));
      onChanged();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(null);
    }
  };

  // A blocked plan keeps the assumed-day steps of its explanation.
  const explanation = (plan.blocked === null || plan.explain.length > 0) && (
    <section>
      <h3 data-testid="ibExplainTitle" className="mb-2 text-sm font-semibold">
        {t('ib.explainTitle')}
      </h3>
      <IbExplain steps={plan.explain} />
    </section>
  );

  return (
    <div data-testid="ibOrdersPanel" className="space-y-3">
      <SectionTitle>{t('ib.ordersFor', { date: isoDate(plan.date) })}</SectionTitle>
      {plan.provisional && (
        <p data-testid="ibProvisional" className="rounded border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {t('ib.provisional')}
        </p>
      )}
      {plan.notCountedYet && (
        <p data-testid="ibNotCountedYet" role="status" className="text-sm text-muted-foreground">
          {t('ib.assumed.notCountedYet', { date: isoDate(plan.notCountedYet) })}
        </p>
      )}
      {plan.blocked !== null ? (
        <>
          <p data-testid="ibBlocked" className="text-sm">
            {blockedText(t, plan.blocked)}
          </p>
          {detail.sent === 'differs' && (
            <p data-testid="ibOrdersSentBefore" role="status" className="text-sm text-warning">
              {t('ib.ordersSentBefore')}
            </p>
          )}
          {explanation}
        </>
      ) : (
        <>
          {plan.orders.length === 0 ? (
            <EmptyNote>
              <span data-testid="ibNoOrders">{t('ib.noOrders')}</span>
            </EmptyNote>
          ) : (
            <IbOrderTable orders={plan.orders} />
          )}
          {detail.sent === 'differs' && (
            <p data-testid="ibOrdersDiffer" role="status" className="text-sm text-warning">
              {t('ib.ordersDiffer')}
            </p>
          )}
          {detail.sent === 'none' && !plan.provisional && (
            <p data-testid="ibOrdersNotSent" role="status" className="text-sm text-warning">
              {t('ib.ordersNotSent')}
            </p>
          )}
          {plan.warnings.length > 0 && (
            <ul data-testid="ibWarnings" className="list-disc space-y-1 pl-5 text-sm text-warning">
              {plan.warnings.map((w) => (
                <li key={w}>{warningText(t, w)}</li>
              ))}
            </ul>
          )}
          {explanation}
          <div className="flex flex-wrap items-center gap-2">
            <Button busy={busy === 'send'} disabled={busy !== null} onClick={() => void send(true)}>
              {t('ib.resend')}
            </Button>
            {plan.provisional && (
              <Button busy={busy === 'save'} disabled={busy !== null} onClick={() => void send(false)}>
                {t('ib.saveToLog')}
              </Button>
            )}
          </div>
          {note !== null && (
            <p data-testid="ibResendNote" role="status" className="text-sm text-positive">
              {note}
            </p>
          )}
          {error !== null && <ErrorNote message={error} />}
        </>
      )}
    </div>
  );
}
