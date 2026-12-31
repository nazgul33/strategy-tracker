// "Orders for <date>": the day's orders (or why there are none), their warnings and explanation, and the Resend button.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbOrderDto, IbRunDetailDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, EmptyNote, ErrorNote, SectionTitle } from '../ui';
import { IbExplain } from './IbExplain';
import { IbOrderTable } from './IbOrderTable';
import { earlyNote, earlyOnPlanDay, notCountedYetText } from './ibSeenText';
import { blockedText, warningText } from './ibText';

export interface IbOrdersPanelProps {
  detail: IbRunDetailDto;
  /** A resend logged a row: the page re-reads, so the note about the sent orders is up to date. */
  onChanged: () => void;
  /** The page shows the not-counted-yet line elsewhere (the Pending tab, with "Edit and book"): the panel leaves it out. */
  hideNotCountedYet?: boolean;
}

interface Note {
  testId: string;
  text: string;
  tone: 'positive' | 'warning';
}

const sameOrder = (a: IbOrderDto, b: IbOrderDto): boolean =>
  a.side === b.side && a.type === b.type && a.kind === b.kind && a.price === b.price && a.shares === b.shares;

export function IbOrdersPanel({ detail, onChanged, hideNotCountedYet = false }: IbOrdersPanelProps) {
  const t = useT();
  const { plan } = detail;
  const early = earlyOnPlanDay(plan);
  const notCountedYet = notCountedYetText(t, plan);
  // The mark stands under the take-profit row when that is the order whose price was reached; any other plan names the order in a line of its own.
  const markAt = early === null ? -1 : plan.orders.findIndex((o) => sameOrder(o, early.order));
  const onRow = early !== null && markAt >= 0 ? earlyNote(t, early) : null;
  const apart = early !== null && onRow === null ? earlyNote(t, early, true) : null;
  const apartNote = apart !== null && (
    <p data-testid="ibEarlyNote" className="text-sm text-muted-foreground">
      {apart}
    </p>
  );
  const runId = detail.run.id;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const res = await ibApi.resend(runId);
      const key = !res.sent ? 'ib.resendNoSend' : res.delivered ? 'ib.resendSent' : 'ib.resendLogged';
      setNote({ testId: 'ibResendNote', text: t(key, { id: res.logId }), tone: res.sent && res.delivered ? 'positive' : 'warning' });
      onChanged();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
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
      {notCountedYet !== null && !hideNotCountedYet && (
        <p data-testid="ibNotCountedYet" role="status" className="text-sm text-muted-foreground">
          {notCountedYet}
        </p>
      )}
      {plan.blocked !== null ? (
        <>
          <p data-testid="ibBlocked" className="text-sm">
            {blockedText(t, plan.blocked, plan.waitingClose)}
          </p>
          {apartNote}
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
            <IbOrderTable orders={plan.orders} note={onRow === null ? undefined : { index: markAt, text: onRow, testId: 'ibEarlyNote' }} />
          )}
          {apartNote}
          {detail.sent === 'differs' && (
            <p data-testid="ibOrdersDiffer" role="status" className="text-sm text-warning">
              {t('ib.ordersDiffer')}
            </p>
          )}
          {detail.undelivered && (
            <p data-testid="ibOrdersUndelivered" role="status" className="text-sm text-warning">
              {t('ib.ordersUndelivered')}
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
            <Button busy={busy} disabled={busy} onClick={() => void send()}>
              {t('ib.resend')}
            </Button>
          </div>
        </>
      )}
      {note !== null && (
        <p data-testid={note.testId} role="status" className={note.tone === 'positive' ? 'text-sm text-positive' : 'text-sm text-warning'}>
          {note.text}
        </p>
      )}
      {error !== null && <ErrorNote message={error} />}
    </div>
  );
}
