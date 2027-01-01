// Pending tab of an IB run. On top, what settles days in one step (spec D-IB8): the day the run assumes from, the day whose close is not
// stored yet with its "Edit and book", an early take-profit, and the result of the last "Edit and book" with its Undo. Under them
// the pending review (`IbPendingReview`): the run's assumed days and waiting screenshot fills, a group per day, ticked and written by "Confirm
// checked". The panel reads the run detail it is given and asks the page to re-read it after a settle or a press; while one of the two parts
// works, the other rests. A run the page reads again for a reason of its own (new settings, a pause) comes with a raised `refreshKey`, and the view is read again too.
import type { IbOrdersAnswer } from '../../api.ib.assumed.types';
import { useState } from 'react';

import type { IbAssumedDayDto, IbRunDetailDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Button, ErrorNote } from '../ui';
import { IbAssumedDialog } from './IbAssumedDialog';
import { IbPendingReview } from './IbPendingReview';
import { IbSettleUndo } from './IbSettleUndo';
import { earlyPendingText, notCountedYetText } from './ibSeenText';
import { ordersAnswerText } from './ibText';

export interface IbPendingPanelProps {
  runId: number;
  detail: IbRunDetailDto;
  /** Raised by the page with each read of the run it makes for a reason of its own (a status change, a cash change, saved settings): the view is read again. Optional, as MR's is. */
  refreshKey?: number;
  onChanged: () => void;
}

export function IbPendingPanel({ runId, detail, refreshKey = 0, onChanged }: IbPendingPanelProps) {
  const t = useT();
  // The day being edited; `closePending`: it is the finished day whose close is not stored yet.
  const [editing, setEditing] = useState<{ day: IbAssumedDayDto; closePending: boolean } | null>(null);
  // What "Edit and book" said of today's orders; null when it said nothing.
  const [handOrders, setHandOrders] = useState<IbOrdersAnswer>(null);
  // An "Edit and book" save changes the assumed days and what the waiting rows stand against, so the view is read again; the page's `refreshKey` is added to it.
  const [viewKey, setViewKey] = useState(0);
  // A press, a row action or a read of the view is running: no Undo can start.
  const [viewBusy, setViewBusy] = useState(false);
  // The Undo of the newest settle runs: the same guard, both ways. `undone` is the answer of the last one.
  const [undoing, setUndoing] = useState(false);
  const [undone, setUndone] = useState<{ orders: IbOrdersAnswer } | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  // Any new action of the panel drops what an earlier Undo said.
  const clearUndo = () => {
    setUndone(null);
    setUndoError(null);
  };
  const blocked = viewBusy || undoing;
  const settleOrders = ordersAnswerText(t, handOrders);
  const undoneOrders = undone === null ? null : ordersAnswerText(t, undone.orders);

  const notCountedYet = notCountedYetText(t, detail.plan);
  const closePendingDay = detail.plan.closePendingDay ?? null;
  const earlyAssumed = (detail.plan.early ?? []).filter((e) => e.why === 'assumed');
  // One line per early day: the order day's has this line, the not-counted-yet day's is in its own line and a no-close day's in its flag text.
  const earlyToday = earlyAssumed.filter((e) => e.date === detail.plan.date);
  // A run that existed before the upgrade assumes from a later day than its cycle's start.
  const assumeFrom = detail.run.assumeFrom !== null && detail.run.assumeFrom > detail.cycle.startDate ? detail.run.assumeFrom : null;

  return (
    <div data-testid="ibPendingPanel" data-run-id={runId} className="space-y-4">
      {assumeFrom !== null && (
        <p data-testid="ibAssumedFrom" className="text-sm text-muted-foreground">
          {t('ib.assumed.from', { date: assumeFrom })}
        </p>
      )}
      {notCountedYet !== null && (
        <p data-testid="ibNotCountedYet" role="status" className="text-sm text-muted-foreground">
          {notCountedYet}
          {closePendingDay !== null && (
            <Button
              data-testid={`ibEditAndBook-${closePendingDay.date}`}
              className="ml-2"
              disabled={blocked}
              onClick={() => setEditing({ day: closePendingDay, closePending: true })}
            >
              {t('ib.assumed.editAndBook')}
            </Button>
          )}
        </p>
      )}
      {earlyToday.map((e) => (
        <p key={e.date} data-testid={`ibEarlyPending-${e.date}`} className="text-sm text-muted-foreground">
          {earlyPendingText(t, e)}
        </p>
      ))}
      {settleOrders !== null && (
        <div data-testid="ibAssumedResult" className="space-y-1 rounded border border-border bg-muted/40 p-3 text-sm">
          <p>{settleOrders}</p>
        </div>
      )}
      {undone !== null && (
        <div data-testid="ibUndoDone" role="status" className="space-y-1 rounded border border-border bg-muted/40 p-3 text-sm">
          <p>{t('ib.undo.done')}</p>
          {undoneOrders !== null && <p>{undoneOrders}</p>}
        </div>
      )}
      {detail.lastSettle !== null && (
        <IbSettleUndo
          runId={runId}
          last={detail.lastSettle}
          disabled={blocked}
          onBusyChange={(on) => {
            setUndoing(on);
            if (on) clearUndo();
          }}
          onDone={({ orders }) => {
            setHandOrders(null);
            setUndone({ orders });
            setViewKey((k) => k + 1);
            onChanged();
          }}
          onFailed={(message) => {
            setUndoError(message);
            setViewKey((k) => k + 1);
            onChanged();
          }}
        />
      )}
      {undoError !== null && (
        <div data-testid="ibUndoError">
          <ErrorNote message={undoError} />
        </div>
      )}
      <IbPendingReview
        runId={runId}
        detail={detail}
        refreshKey={viewKey + refreshKey}
        disabled={undoing}
        onBusyChange={setViewBusy}
        onAction={clearUndo}
        onChanged={onChanged}
        onEditAndBook={(day) => setEditing({ day, closePending: false })}
      />
      {editing !== null && (
        <IbAssumedDialog
          runId={runId}
          day={editing.day}
          closePending={editing.closePending}
          costPpm={detail.cycle.costPpm}
          takeProfitType={detail.run.settings.takeProfitType}
          onClose={() => setEditing(null)}
          onSaved={(orders) => {
            clearUndo();
            setHandOrders(orders);
            setViewKey((k) => k + 1);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
