// One daily-log entry opened: the plan as it was logged, its orders and explanation, and the check against today's books
// (only a row the server can still check has the button; a notice row, which carries no orders, has no orders section, button or note). `orders` stands in place of the logged orders (a day's assumption
// shows them with what happened to each); `children` come after the orders.
import { useState } from 'react';
import type { ReactNode } from 'react';

import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbLogCheckDto, IbLogDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { Button, EmptyNote, ErrorNote } from '../ui';
import { IbExplain } from './IbExplain';
import { IbLogCheckResult } from './IbLogCheckResult';
import { IbLogState } from './IbLogState';
import { IbOrderTable } from './IbOrderTable';
import { laterSplitTexts } from './ibEntryText';

interface IbLogEntryProps {
  runId: number;
  entry: IbLogDto;
  orders?: ReactNode;
  children?: ReactNode;
}

/** Another entry in the same place starts fresh: its check, its refusal and its not-checkable note are its own. */
export function IbLogEntry(props: IbLogEntryProps) {
  return <OpenEntry key={props.entry.id} {...props} />;
}

function OpenEntry({ runId, entry, orders, children }: IbLogEntryProps) {
  const t = useT();
  const [check, setCheck] = useState<IbLogCheckDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The server refused the check because the row is not checkable any more: the button goes and the note that says so stays.
  const [stale, setStale] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setCheck(await ibApi.checkLog(runId, entry.id));
    } catch (err) {
      setCheck(null);
      if (err instanceof ApiError && err.status === 409 && err.code === 'ib-log-not-checkable') setStale(true);
      else setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  const laterSplits = laterSplitTexts(t, entry.laterSplits);
  const notice = entry.kind === 'changed' || entry.kind === 'cancelled';

  return (
    <div data-testid="ibLogEntry" data-log-id={entry.id} className="space-y-4 rounded border border-border bg-muted/30 p-3">
      {laterSplits.length > 0 && (
        <div data-testid="ibLogLaterSplits" className="space-y-1 text-sm text-muted-foreground">
          {laterSplits.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
      <IbLogState state={entry.state} />
      {orders ??
        (notice ? null : (
          <section className="space-y-1">
            <h4 className="text-sm font-semibold">{t('ib.logLoggedOrders')}</h4>
            {entry.orders.length === 0 ? <EmptyNote>{t('ib.logNoOrders')}</EmptyNote> : <IbOrderTable orders={entry.orders} testId="ibLogOrders" />}
          </section>
        ))}
      {children}
      {entry.explain.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold">{t('ib.explainTitle')}</h4>
          <IbExplain steps={entry.explain} />
        </section>
      )}
      {notice ? null : entry.checkable && !stale ? (
        <section className="space-y-2">
          <Button data-testid="ibLogCheck" busy={busy} disabled={busy} onClick={() => void run()}>
            {t('ib.logCheck')}
          </Button>
          {error !== null && <ErrorNote message={error} />}
          {check !== null && <IbLogCheckResult entry={entry} check={check} loggedShown={orders === undefined} />}
        </section>
      ) : (
        <p data-testid="ibLogNotCheckable" className="text-sm text-muted-foreground">
          {t('ib.logNotCheckable')}
        </p>
      )}
    </div>
  );
}
