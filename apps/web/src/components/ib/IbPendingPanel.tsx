// Pending tab of an IB run. On top, what settles days in one step (spec D-IB8): the day the run assumes from, the day whose close is not
// stored yet with its "Edit and book", an early take-profit, the result of the last settle with its Undo, and "Filled as assumed". Under them
// the pending review (`IbPendingReview`): the run's assumed days and waiting screenshot fills, a group per day, ticked and written by "Confirm
// checked". The panel reads the run detail it is given and asks the page to re-read it after a settle or a press; while one of the two parts
// works, the other rests. A run the page reads again for a reason of its own (new settings, a pause) has the view read again too.
import { useEffect, useRef, useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbAssumedDayDto, IbRunDetailDto, IbSettleResultDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Button, ErrorNote, Modal } from '../ui';
import { IbAssumedDialog } from './IbAssumedDialog';
import { ibWriteErrorText } from './cycleEndText';
import { assumedThrough, countText, needsReread, settleResultTexts } from './ibAssumedText';
import { IbPendingReview } from './IbPendingReview';
import { IbSettleUndo } from './IbSettleUndo';
import { earlyPendingText, notCountedYetText } from './ibSeenText';
import { resentText, type IbResent } from './ibText';
import { useCycleEndAccept } from './useCycleEndAccept';

export interface IbPendingPanelProps {
  runId: number;
  detail: IbRunDetailDto;
  onChanged: () => void;
}

export function IbPendingPanel({ runId, detail, onChanged: askPage }: IbPendingPanelProps) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IbSettleResultDto | null>(null);
  // The day being edited; `closePending`: it is the finished day whose close is not stored yet.
  const [editing, setEditing] = useState<{ day: IbAssumedDayDto; closePending: boolean } | null>(null);
  // What "Edit and book" said of the changed orders; null when it sent none.
  const [handResent, setHandResent] = useState<IbResent | null>(null);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const settling = useRef(false);
  const { withAccept, dialog: cycleEndDialog } = useCycleEndAccept();
  // A settle changes the assumed days and what the waiting rows stand against, so the view is read again.
  const [viewKey, setViewKey] = useState(0);
  // The next run the page hands down is one the panel expects: the read the page made as it opened the tab, or one the panel or its view
  // asked for, each beside a read of the view. Any other run was read for a reason of the page's own, and the view is read again with it.
  const expected = useRef(true);
  const seenDetail = useRef(detail);
  useEffect(() => {
    if (seenDetail.current === detail) return;
    seenDetail.current = detail;
    if (expected.current) expected.current = false;
    else setViewKey((k) => k + 1);
  }, [detail]);
  const onChanged = () => {
    expected.current = true;
    askPage();
  };
  // A press, a row action or a read of the view is running: no settle can start, as nothing of the view works while a settle runs.
  const [viewBusy, setViewBusy] = useState(false);
  // The Undo of the newest settle runs: the same guard, both ways. `undone` is the answer of the last one (whether the orders went out).
  const [undoing, setUndoing] = useState(false);
  const [undone, setUndone] = useState<IbResent | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  // Any new action of the panel drops what an earlier Undo said.
  const clearUndo = () => {
    setUndone(null);
    setUndoError(null);
  };
  const blocked = busy || viewBusy || undoing;
  const settled = result ?? handResent;
  const settleResent = settled === null ? null : resentText(t, settled);
  const undoneResent = undone === null ? null : resentText(t, undone);

  const { assumedDays: days } = detail.plan;
  const notCountedYet = notCountedYetText(t, detail.plan);
  const closePendingDay = detail.plan.closePendingDay ?? null;
  const earlyAssumed = (detail.plan.early ?? []).filter((e) => e.why === 'assumed');
  // One line per early day: the order day's has this line, the not-counted-yet day's is in its own line and a no-close day's in its flag text.
  const earlyToday = earlyAssumed.filter((e) => e.date === detail.plan.date);
  const unflagged = days.filter((d) => d.flag === null).length;
  const through = assumedThrough(days);
  // A run that existed before the upgrade assumes from a later day than its cycle's start.
  const assumeFrom = detail.run.assumeFrom !== null && detail.run.assumeFrom > detail.cycle.startDate ? detail.run.assumeFrom : null;

  const ask = (open: boolean) => {
    setError(null);
    setAsking(open);
  };

  const settle = async (day: string) => {
    if (settling.current) return;
    settling.current = true;
    setBusy(true);
    setError(null);
    clearUndo();
    try {
      const settled = await withAccept((acceptCycleEnd) => ibApi.settleAsAssumed(runId, day, { acceptCycleEnd }));
      // Cancelled at the warning: nothing was booked.
      if (settled === null) return;
      setResult(settled);
      setHandResent(null);
      setAsking(false);
      setViewKey((k) => k + 1);
      onChanged();
    } catch (err) {
      // Anything but a refusal may have booked the days, and two refusals say the page is stale: the page re-reads, and the
      // question stays open with the error.
      if (needsReread(err)) {
        setViewKey((k) => k + 1);
        onChanged();
      }
      setError(ibWriteErrorText(err, t));
    } finally {
      settling.current = false;
      setBusy(false);
    }
  };

  return (
    <div data-testid="ibPendingPanel" data-run-id={runId} className="space-y-4">
      {assumeFrom !== null && (
        <p data-testid="ibAssumedFrom" className="text-sm text-muted-foreground">
          {t('ib.assumed.from', { date: assumeFrom })}
        </p>
      )}
      {notCountedYet !== null && (
        <p data-testid="ibNotCountedYet" className="text-sm text-muted-foreground">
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
      {(result !== null || handResent !== null) && (
        <div data-testid="ibAssumedResult" className="space-y-1 rounded border border-border bg-muted/40 p-3 text-sm">
          {(result === null ? [] : settleResultTexts(t, result)).map((text) => (
            <p key={text}>{text}</p>
          ))}
          {settleResent !== null && <p>{settleResent}</p>}
        </div>
      )}
      {undone !== null && (
        <div data-testid="ibUndoDone" role="status" className="space-y-1 rounded border border-border bg-muted/40 p-3 text-sm">
          <p>{t('ib.undo.done')}</p>
          {undoneResent !== null && <p>{undoneResent}</p>}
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
          onDone={({ resent, delivered }) => {
            setResult(null);
            setHandResent(null);
            setUndone({ resent, delivered });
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
      {through !== null && (
        <Button variant="primary" data-testid="ibFilledAsAssumed" disabled={blocked} onClick={() => ask(true)}>
          {countText(t, 'ib.assumed.filledAs', unflagged)}
        </Button>
      )}
      <IbPendingReview
        runId={runId}
        detail={detail}
        refreshKey={viewKey}
        disabled={busy || undoing}
        onBusyChange={setViewBusy}
        onAction={clearUndo}
        onChanged={onChanged}
        onEditAndBook={(day) => setEditing({ day, closePending: false })}
      />
      {asking && through !== null && (
        <Modal title={countText(t, 'ib.assumed.filledAs', unflagged)} onClose={() => ask(false)} closeOnEscape={false} dismissible={!busy}>
          <div className="space-y-3">
            {error !== null && <ErrorNote message={error} />}
            <p className="text-sm">{t('ib.assumed.filledAsConfirm')}</p>
            <div className="flex justify-end gap-2">
              <Button disabled={busy} onClick={() => ask(false)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" busy={busy} onClick={() => void settle(through)}>
                {t('confirm')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {editing !== null && (
        <IbAssumedDialog
          runId={runId}
          day={editing.day}
          closePending={editing.closePending}
          costPpm={detail.cycle.costPpm}
          takeProfitType={detail.run.settings.takeProfitType}
          onClose={() => setEditing(null)}
          onSaved={(outcome) => {
            setResult(null);
            clearUndo();
            setHandResent(outcome.resent ? outcome : null);
            setViewKey((k) => k + 1);
            onChanged();
          }}
        />
      )}
      {cycleEndDialog}
    </div>
  );
}
