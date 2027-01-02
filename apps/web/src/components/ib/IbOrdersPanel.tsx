// "Orders for <date>": the orders sent once the day is fixed, else the plan's (or why there are none), their warnings and explanation, and the
// buttons: Resend for a fixed day of an active run, "The market is open" while the outside calendar holds the orders back.
import { useState } from 'react';
import type { ReactNode } from 'react';

import { ibApi } from '../../api.ib';
import type { IbMarketOutcome } from '../../api.ib';
import type { IbOrderDto, IbRunDetailDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { isoDate, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { bannerOwnsResume } from '../SplitPauseParts';
import { Button, EmptyNote, ErrorNote, SectionTitle } from '../ui';
import { IbAgainNote, IbVoidedDayNote } from './IbDayCancelNote';
import { IbExplain } from './IbExplain';
import { IbOrderTable } from './IbOrderTable';
import { earlyNote, earlyOnPlanDay, notCountedYetText } from './ibSeenText';
import { blockedText, fixedOrders, warningText } from './ibText';

export interface IbOrdersPanelProps {
  detail: IbRunDetailDto;
  /** A button's press was answered: the page reads the run again. */
  onChanged: () => void;
  /** The page shows the not-counted-yet line elsewhere (the Pending tab, with "Edit and book"): the panel leaves it out. */
  hideNotCountedYet?: boolean;
  /** The run is being read again, or that read failed: what comes next for a voided day may have happened. */
  stale?: boolean;
}

interface Note {
  testId: string;
  text: string;
  tone: 'positive' | 'warning';
}

const MARKET_KEY: Record<IbMarketOutcome, string> = {
  sent: 'ib.marketOpen.sent',
  'no-orders': 'ib.marketOpen.noOrders',
  'not-needed': 'ib.marketOpen.notNeeded',
};

const sameOrder = (a: IbOrderDto, b: IbOrderDto): boolean =>
  a.side === b.side && a.type === b.type && a.kind === b.kind && a.price === b.price && a.shares === b.shares;

export function IbOrdersPanel({ detail, onChanged, hideNotCountedYet = false, stale = false }: IbOrdersPanelProps) {
  const t = useT();
  const { plan, fixed, run, dayCancel, splitHold } = detail;
  const cancelled = fixed?.cancelled ?? null;
  // Once a part is fixed the panel is about what was sent, whether or not the plan is blocked now. A cancelled day has no orders.
  const sentDay = cancelled === null && fixed !== null && fixed.parts.length > 0 ? fixed : null;
  const listed = cancelled !== null ? null : sentDay !== null ? fixedOrders(detail) : plan.blocked === null ? plan.orders : null;
  // The two blocks the owner has to act on are still said above the sent orders.
  const finished = sentDay !== null && (plan.blocked === 'unsettled' || plan.blocked === 'no-funds') ? plan.blocked : null;
  // The warnings and the explanation are the current plan's: under sent orders that differ they would describe other orders.
  const otherPlan = sentDay !== null && detail.sent === 'differs';
  // The server sends a day's orders again for an active run only, and only orders it can read.
  const resendable = sentDay !== null && run.status === 'active' && listed !== null;
  // A day fixed with no orders has nothing at the broker to cancel.
  const noneSent = fixedOrders(detail)?.length === 0;
  const early = earlyOnPlanDay(plan);
  const notCountedYet = notCountedYetText(t, plan);
  // The mark stands under the take-profit row when that is the order whose price was reached; any other list names the order in a line of its own.
  const markAt = early === null || listed === null ? -1 : listed.findIndex((o) => sameOrder(o, early.order));
  const onRow = early !== null && markAt >= 0 ? earlyNote(t, early) : null;
  const apart = early !== null && onRow === null ? earlyNote(t, early, true) : null;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);

  const press = async (work: () => Promise<Note>) => {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      setNote(await work());
      onChanged();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  const resend = () =>
    press(async () => {
      const res = await ibApi.resend(run.id);
      const key = !res.sent ? 'ib.resendNoSend' : res.delivered ? 'ib.resendSent' : 'ib.resendLogged';
      return { testId: 'ibResendNote', text: t(key, { id: res.logId }), tone: res.sent && res.delivered ? 'positive' : 'warning' };
    });

  const openMarket = () =>
    press(async () => {
      const { outcome } = await ibApi.openMarket(run.id);
      return { testId: 'ibMarketOpenNote', text: t(MARKET_KEY[outcome]), tone: outcome === 'sent' ? 'positive' : 'warning' };
    });

  let ordersArea: ReactNode;
  if (cancelled !== null) {
    const banner = splitHold !== null || bannerOwnsResume(run, splitHold);
    ordersArea = <IbVoidedDayNote cancelled={cancelled} noneSent={noneSent} dayCancel={dayCancel} run={run} banner={banner} stale={stale} />;
  } else if (sentDay === null && plan.blocked !== null) {
    ordersArea = (
      <p data-testid="ibBlocked" className="text-sm">
        {blockedText(t, plan.blocked, plan.waitingClose)}
      </p>
    );
  } else if (listed === null) {
    ordersArea = (
      <p data-testid="ibOrdersUnreadable" role="status" className="text-sm text-warning">
        {t('ib.ordersUnreadable')}
      </p>
    );
  } else if (listed.length === 0) {
    ordersArea = (
      <EmptyNote>
        <span data-testid="ibNoOrders">{t('ib.noOrders')}</span>
      </EmptyNote>
    );
  } else {
    ordersArea = <IbOrderTable orders={listed} note={onRow === null ? undefined : { index: markAt, text: onRow, testId: 'ibEarlyNote' }} />;
  }

  const warningLine = (testId: string, text: string) => (
    <p data-testid={testId} role="status" className="text-sm text-warning">
      {text}
    </p>
  );

  return (
    <div data-testid="ibOrdersPanel" className="space-y-3">
      <SectionTitle>{t('ib.ordersFor', { date: isoDate(plan.date) })}</SectionTitle>
      {detail.marketClosed && (
        <div className="flex flex-wrap items-center gap-2">
          {warningLine('ibMarketClosed', t('ib.marketClosed'))}
          <Button busy={busy} disabled={busy} onClick={() => void openMarket()}>
            {t('ib.marketOpen')}
          </Button>
        </div>
      )}
      {notCountedYet !== null && !hideNotCountedYet && (
        <p data-testid="ibNotCountedYet" role="status" className="text-sm text-muted-foreground">
          {notCountedYet}
        </p>
      )}
      {finished !== null && (
        <>
          <p data-testid="ibBlocked" className="text-sm">
            {finished === 'no-funds' ? t('ib.blocked.noFundsSent') : blockedText(t, finished, plan.waitingClose)}
          </p>
          {listed !== null && listed.length > 0 && warningLine('ibOrdersStay', t('ib.ordersStay'))}
        </>
      )}
      {sentDay !== null && detail.lateList !== undefined && (
        <p data-testid="ibLateList" className="text-sm tabular-nums">
          {t('ib.lateList', { before: priceUsd(detail.lateList.before), after: priceUsd(detail.lateList.after) })}
        </p>
      )}
      {cancelled === null && dayCancel !== null && dayCancel.replacesAt !== null && <IbAgainNote dayCancel={dayCancel} noOrders={listed?.length === 0} />}
      {ordersArea}
      {apart !== null && (
        <p data-testid="ibEarlyNote" className="text-sm text-muted-foreground">
          {apart}
        </p>
      )}
      {finished === null && listed !== null && detail.sent === 'differs' && warningLine('ibOrdersDiffer', t('ib.ordersDiffer'))}
      {resendable && detail.undelivered && warningLine('ibOrdersUndelivered', t('ib.ordersUndelivered'))}
      {sentDay === null && listed !== null && detail.sent === 'none' && warningLine('ibOrdersNotSent', t('ib.ordersNotSent'))}
      {sentDay !== null && run.status === 'closed' && !noneSent && warningLine('ibClosedOrdersOut', t('ib.closedOrdersOut', { date: isoDate(sentDay.date) }))}
      {!otherPlan && plan.blocked === null && plan.warnings.length > 0 && (
        <ul data-testid="ibWarnings" className="list-disc space-y-1 pl-5 text-sm text-warning">
          {plan.warnings.map((w) => (
            <li key={w}>{warningText(t, w)}</li>
          ))}
        </ul>
      )}
      {/* A blocked plan keeps the assumed-day steps of its explanation. */}
      {!otherPlan && (plan.blocked === null || plan.explain.length > 0) && (
        <section>
          <h3 data-testid="ibExplainTitle" className="mb-2 text-sm font-semibold">
            {t('ib.explainTitle')}
          </h3>
          <IbExplain steps={plan.explain} />
        </section>
      )}
      {resendable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button busy={busy} disabled={busy} onClick={() => void resend()}>
            {t('ib.resend')}
          </Button>
        </div>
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
