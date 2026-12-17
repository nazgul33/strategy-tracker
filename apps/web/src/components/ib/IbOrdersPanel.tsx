// "Orders for <date>": the day's orders (or why there are none), their warnings and explanation, and the Resend and
// "Try fetching the current price" buttons.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbOrderDto, IbReferenceOutcome, IbRunDetailDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { Button, EmptyNote, ErrorNote, SectionTitle } from '../ui';
import { IbExplain } from './IbExplain';
import { IbOrderTable } from './IbOrderTable';
import { earlyNote, earlyOnPlanDay, notCountedYetText } from './ibSeenText';
import { blockedText, warningText, type IbResent } from './ibText';

export interface IbOrdersPanelProps {
  detail: IbRunDetailDto;
  /** A resend logged a row: the page re-reads, so the note about the sent orders is up to date. */
  onChanged: () => void;
  /** The page shows the not-counted-yet line elsewhere (the Pending tab, with "Edit and book"): the panel leaves it out. */
  hideNotCountedYet?: boolean;
}

const FETCH_REF_KEYS: Record<Exclude<IbReferenceOutcome, 'stored'>, string> = {
  final: 'ib.fetchRef.final',
  blocked: 'ib.fetchRef.blocked',
  'not-today': 'ib.fetchRef.notToday',
  'too-early': 'ib.fetchRef.tooEarly',
  'no-price': 'ib.fetchRef.noPrice',
  'split-held': 'ib.fetchRef.splitHeld',
};

/** The press stored nothing and the orders stay provisional (or blocked): not a success. */
const NEUTRAL_OUTCOMES: readonly IbReferenceOutcome[] = ['blocked', 'not-today', 'too-early', 'no-price', 'split-held'];

/** The method's reference price is the one at 04:30 New York; the server refuses an earlier press. */
const REFERENCE_FROM = '04:30';

interface Note {
  testId: string;
  text: string;
  tone: 'positive' | 'warning';
}

const fetchRefKey = (outcome: IbReferenceOutcome, { resent, delivered }: IbResent): string =>
  outcome === 'stored' ? (!resent ? 'ib.fetchRef.stored' : delivered ? 'ib.fetchRef.storedSent' : 'ib.fetchRef.storedLogged') : FETCH_REF_KEYS[outcome];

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
  const [busy, setBusy] = useState<'send' | 'fetch' | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canFetch = plan.provisional && plan.blocked === null && plan.date === detail.today && detail.nowTime >= REFERENCE_FROM;

  const run = async (kind: 'send' | 'fetch', act: () => Promise<Note>) => {
    setBusy(kind);
    setNote(null);
    setError(null);
    try {
      setNote(await act());
      onChanged();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(null);
    }
  };
  const send = () =>
    run('send', async () => {
      const res = await ibApi.resend(runId);
      const key = !res.sent ? 'ib.resendNoSend' : res.delivered ? 'ib.resendSent' : 'ib.resendLogged';
      return { testId: 'ibResendNote', text: t(key, { id: res.logId }), tone: res.sent && res.delivered ? 'positive' : 'warning' };
    });
  const fetchRef = () =>
    run('fetch', async () => {
      const res = await ibApi.fetchReference(runId);
      return {
        testId: 'ibFetchRefNote',
        text: t(fetchRefKey(res.outcome, res)),
        tone: NEUTRAL_OUTCOMES.includes(res.outcome) || (res.resent && !res.delivered) ? 'warning' : 'positive',
      };
    });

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
            <Button busy={busy === 'send'} disabled={busy !== null} onClick={() => void send()}>
              {t('ib.resend')}
            </Button>
            {canFetch && (
              <Button data-testid="ibFetchRef" busy={busy === 'fetch'} disabled={busy !== null} onClick={() => void fetchRef()}>
                {t('ib.fetchRef')}
              </Button>
            )}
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
