// Pending tab of an IB run: the days whose fills are assumed, what is assumed for each of their orders, and the two ways
// to settle them, with the screenshot fills that wait for the run under the day they are dated (`IbPendingRows`). It reads the
// run detail it is given and asks the page to re-read it after a settle or a confirm.
import { useRef, useState, type ReactNode } from 'react';

import { ibApi } from '../../api.ib';
import type { IbAssumedDayDto, IbRunDetailDto, IbSettleResultDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Button, EmptyNote, ErrorNote, Modal } from '../ui';
import { IbAssumedDialog } from './IbAssumedDialog';
import { IbAssumedDayTable } from './IbAssumedDayTable';
import { ibWriteErrorText } from './cycleEndText';
import { assumedDayHead, assumedFlagText, assumedThrough, countText, needsReread, settleResultTexts } from './ibAssumedText';
import { IbPendingRows } from './IbPendingRows';
import { IbSettleUndo } from './IbSettleUndo';
import { earlyPendingText, notCountedYetText } from './ibSeenText';
import { resentText, type IbResent } from './ibText';
import { useCycleEndAccept } from './useCycleEndAccept';

export interface IbPendingPanelProps {
  runId: number;
  detail: IbRunDetailDto;
  onChanged: () => void;
}

export function IbPendingPanel({ runId, detail, onChanged }: IbPendingPanelProps) {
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
  // A settle changes what the waiting rows stand against (their labels), so they are read again.
  const [rowsKey, setRowsKey] = useState(0);
  // A row action, Confirm all or a read of the list is running: no settle can start, as no row action can while a settle runs.
  const [rowsBusy, setRowsBusy] = useState(false);
  // The Undo of the newest settle runs: the same guard, both ways. `undone` is the answer of the last one (whether the orders went out).
  const [undoing, setUndoing] = useState(false);
  const [undone, setUndone] = useState<IbResent | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  // Any new action of the panel drops what an earlier Undo said.
  const clearUndo = () => {
    setUndone(null);
    setUndoError(null);
  };
  const blocked = busy || rowsBusy || undoing;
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
      setRowsKey((k) => k + 1);
      onChanged();
    } catch (err) {
      // Anything but a refusal may have booked the days, and two refusals say the page is stale: the page re-reads, and the
      // question stays open with the error.
      if (needsReread(err)) {
        setRowsKey((k) => k + 1);
        onChanged();
      }
      setError(ibWriteErrorText(err, t));
    } finally {
      settling.current = false;
      setBusy(false);
    }
  };

  // An assumed day: its head, its orders with what is assumed for each, and under them the screenshot fills dated that day.
  const renderDay = (day: IbAssumedDayDto, rows: ReactNode) => (
    <section data-testid={`ibAssumedDay-${day.date}`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold tabular-nums">{assumedDayHead(t, day)}</h3>
        <Button data-testid={`ibEditAndBook-${day.date}`} disabled={blocked} onClick={() => setEditing({ day, closePending: false })}>
          {t('ib.assumed.editAndBook')}
        </Button>
      </div>
      {day.flag === null ? (
        <IbAssumedDayTable day={day} />
      ) : (
        <p data-testid={`ibAssumedFlag-${day.date}`} className="text-sm text-warning">
          {day.flag === 'misfit' && detail.plan.blocked === 'split-books'
            ? t('ib.assumed.flag.misfitSplit')
            : assumedFlagText(t, day.flag, earlyAssumed.find((e) => e.date === day.date))}
        </p>
      )}
      {rows}
    </section>
  );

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
            setRowsKey((k) => k + 1);
            onChanged();
          }}
          onFailed={(message) => {
            setUndoError(message);
            setRowsKey((k) => k + 1);
            onChanged();
          }}
        />
      )}
      {undoError !== null && (
        <div data-testid="ibUndoError">
          <ErrorNote message={undoError} />
        </div>
      )}
      {days.length === 0 && earlyAssumed.length === 0 && <EmptyNote>{t('ib.assumed.empty')}</EmptyNote>}
      {through !== null && (
        <Button variant="primary" data-testid="ibFilledAsAssumed" disabled={blocked} onClick={() => ask(true)}>
          {countText(t, 'ib.assumed.filledAs', unflagged)}
        </Button>
      )}
      <IbPendingRows
        runId={runId}
        costPpm={detail.cycle.costPpm}
        days={days}
        onChanged={onChanged}
        refreshKey={rowsKey}
        warnDays={detail.warnDays}
        disabled={busy || undoing}
        onBusyChange={setRowsBusy}
        onAction={clearUndo}
        renderDay={renderDay}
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
            setRowsKey((k) => k + 1);
            onChanged();
          }}
        />
      )}
      {cycleEndDialog}
    </div>
  );
}
