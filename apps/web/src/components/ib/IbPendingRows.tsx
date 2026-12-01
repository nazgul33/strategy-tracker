// The screenshot fills of an IB run that wait for the owner's decision, shown on the Pending tab by the day they are dated.
// It reads the list once and draws each assumed day through `renderDay`, with that day's waiting rows under it; the days that
// have waiting rows but are not assumed come after, each in a section of its own. Confirm all sits above the first group.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbConfirmAllResult, IbPendingDto } from '../../api.ib.pending.types';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { errorText, isRefusal } from '../../errortext';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { KeepImagePrompt } from '../forms/KeepImagePrompt';
import { useAsync } from '../hooks';
import { Button, ErrorNote } from '../ui';
import { warnDayOf, type IbWarnDay } from './ibFillWarning';
import { IbConfirmAllSummary } from './IbConfirmAllSummary';
import { IbPendingRowDialog } from './IbPendingRowDialog';
import { IbPendingRowTable } from './IbPendingRowTable';
import { groupPendingByDay, leftByConfirmAll, orderLineText, settlesDay, unmatchedFilled } from './ibPendingRowText';

export interface IbPendingRowsProps {
  runId: number;
  /** The fee rate of the cycle: the automatic fee the edit dialog shows. */
  costPpm: number;
  /** The assumed days of the run (`detail.plan.assumedDays`): what a confirm replaces. */
  days: IbAssumedDayDto[];
  /** After a confirm or a reject (the books, the counts and the assumed days may have changed): the page reads the run again. */
  onChanged: () => void;
  /** A changed key reads the list again, in place. */
  refreshKey?: number;
  /** The days a fill that settles its day would take something from (`detail.warnDays`): what the sections of days that are not assumed days warn of. */
  warnDays?: IbWarnDay[];
  /** True while the panel settles days: no row action can start. */
  disabled?: boolean;
  /** Told when a row action, Confirm all or a read of the list starts and ends: the panel's settle buttons wait for it. */
  onBusyChange?: (busy: boolean) => void;
  /** Draws an assumed day: its head and orders, with `rows` (its waiting fills; null when none wait) under them. */
  renderDay: (day: IbAssumedDayDto, rows: ReactNode) => ReactNode;
}

// One action at a time; 'list' is the re-read that follows an edit.
type Busy = number | 'all' | 'list' | null;

export function IbPendingRows({ runId, costPpm, days, onChanged, refreshKey, warnDays = [], disabled = false, onBusyChange, renderDay }: IbPendingRowsProps) {
  const t = useT();
  const { data, error, reload } = useAsync(() => ibApi.listPending(runId), [runId]);
  // Every read of the list after the first, whatever started it: the rows on screen are stale until it lands.
  const [reading, setReading] = useState(false);
  const read = useCallback(async () => {
    setReading(true);
    try {
      await reload();
    } finally {
      setReading(false);
    }
  }, [reload]);
  const seenKey = useRef(refreshKey);
  useEffect(() => {
    if (seenKey.current === refreshKey) return;
    seenKey.current = refreshKey;
    void read();
  }, [refreshKey, read]);
  const [editing, setEditing] = useState<IbPendingDto | null>(null);
  // The row as it was when the button was pressed: a confirm sends what the page showed then.
  type KeepAsk = { row: IbPendingDto; action: 'confirm' | 'reject' };
  const [keepAsk, setKeepAsk] = useState<KeepAsk | null>(null);
  const asking = useRef<KeepAsk | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [summary, setSummary] = useState<{ result: IbConfirmAllResult; rows: IbPendingDto[] } | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const acting = useRef(false);

  const clearNotes = () => {
    setSummary(null);
    setPanelError(null);
    setResent(false);
  };

  // Re-reads the list, then lets the run page re-read its books, counts and assumed days.
  const refresh = async () => {
    await read();
    onChanged();
  };

  // Runs one action: the second call before the first has ended is dropped.
  const exclusive = async (who: Busy, run: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(who);
    try {
      await run();
    } finally {
      acting.current = false;
      setBusy(null);
    }
  };

  const decide = (row: IbPendingDto, action: 'confirm' | 'reject', keepImage?: boolean) =>
    exclusive(row.id, async () => {
      clearNotes();
      setRowErrors((prev) => ({ ...prev, [row.id]: '' }));
      try {
        if (action === 'confirm') setResent((await ibApi.confirmPending(runId, row, keepImage)).resent);
        else await ibApi.rejectPending(runId, row.id, keepImage);
        await refresh();
      } catch (err) {
        if (isRefusal(err)) {
          setRowErrors((prev) => ({ ...prev, [row.id]: errorText(err, t, 'ibErr') }));
        } else {
          // The row may be gone (decided elsewhere) or the answer may have been lost: say it here, then look again.
          setPanelError(errorText(err, t, 'ibErr'));
          await refresh();
        }
      }
    });

  // A reject, or a confirm of a row the owner edited, asks first whether to keep the screenshot, when there is one. Asking is not an
  // action: nothing is busy and nothing is sent until a choice is made. While a question is open no row action, Edit or Confirm all
  // starts, so a choice always meets an idle panel and the question cannot be replaced. `asking` is the ref of `keepAsk`, for the
  // handlers of one batch of clicks.
  const ask = (row: IbPendingDto, action: 'confirm' | 'reject') => {
    if (acting.current || asking.current) return;
    if (row.hasImage && (action === 'reject' || row.edited)) {
      asking.current = { row, action };
      setKeepAsk(asking.current);
    } else void decide(row, action);
  };

  const closeAsk = () => {
    asking.current = null;
    setKeepAsk(null);
  };

  const confirmAll = () =>
    exclusive('all', async () => {
      const snapshot = data ?? [];
      setRowErrors({});
      clearNotes();
      try {
        const result = await ibApi.confirmAllPending(runId);
        setSummary({ result, rows: snapshot });
        await refresh();
      } catch (err) {
        // The server books row by row, so some may have been booked before it failed.
        setPanelError(`${errorText(err, t, 'ibErr')} ${t('ib.confirmAll.maybeBooked')}`);
        await refresh();
      }
    });

  // After an edit is saved, or after the dialog found its row already decided: stay busy until the list is back.
  const settle = (message?: string) =>
    exclusive('list', async () => {
      clearNotes();
      if (message !== undefined) setPanelError(message);
      await refresh();
    });

  const saved = () => {
    if (editing) setRowErrors((prev) => ({ ...prev, [editing.id]: '' }));
    void settle();
  };

  const blocked = busy !== null || reading || disabled;
  useEffect(() => {
    onBusyChange?.(busy !== null || reading);
  }, [busy, reading, onBusyChange]);

  const rows = error === undefined ? (data ?? []) : [];
  const groups = groupPendingByDay(rows);
  const assumedDates = new Set(days.map((d) => d.date));
  const table = (list: IbPendingDto[], day?: IbAssumedDayDto) => (
    <IbPendingRowTable
      rows={list}
      day={day}
      busy={blocked}
      busyRow={typeof busy === 'number' ? busy : null}
      rowErrors={rowErrors}
      onEdit={(row) => {
        if (!asking.current) setEditing(row);
      }}
      onDecide={ask}
    />
  );

  // What a confirm does to an assumed day, said before the press.
  const dayRows = (day: IbAssumedDayDto) => {
    const list = groups.find((g) => g.date === day.date)?.rows ?? [];
    if (list.length === 0) return null;
    // On a flagged day nothing is assumed, so a confirm replaces nothing there.
    const replaces = day.flag === null && settlesDay(list);
    const unmatched = replaces ? unmatchedFilled(day, list) : [];
    // Without "Confirm all", each confirm settles the day and can send orders, so the day's other rows are worked out again after each.
    const oneByOne = day.flag === null && list.filter((r) => !leftByConfirmAll(r)).length >= 2;
    return (
      <div className="space-y-2">
        {replaces && (
          <p data-testid={`ibPendingReplaces-${day.date}`} className="text-sm text-warning">
            {t('ib.pendingRows.replaces')}
          </p>
        )}
        {unmatched.length > 0 && (
          <p data-testid={`ibPendingUnmatched-${day.date}`} className="text-sm">
            {t('ib.pendingRows.unmatched', { list: unmatched.map((o) => orderLineText(t, o)).join(', ') })}
          </p>
        )}
        {oneByOne && (
          <p data-testid={`ibPendingOneByOne-${day.date}`} className="text-sm text-muted-foreground">
            {t('ib.pendingRows.oneByOne')}
          </p>
        )}
        {table(list, day)}
      </div>
    );
  };

  const others = groups.filter((g) => !assumedDates.has(g.date));
  if (days.length === 0 && rows.length === 0 && error === undefined) return null;

  return (
    <div data-testid="ibPendingRows" className="space-y-4">
      {error !== undefined && (
        <div className="flex items-center gap-3">
          <ErrorNote message={error} />
          <Button onClick={() => void read()}>{t('retry')}</Button>
        </div>
      )}
      {rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('ib.pendingRows.head')}</h3>
          <Button
            variant="primary"
            data-testid="ibPendingConfirmAll"
            busy={busy === 'all'}
            disabled={blocked}
            onClick={() => {
              if (!asking.current) void confirmAll();
            }}
          >
            {t('ib.pendingRows.confirmAll')}
          </Button>
        </div>
      )}
      {panelError !== null && (
        <div data-testid="ibPendingPanelError">
          <ErrorNote message={panelError} />
        </div>
      )}
      {resent && (
        <p data-testid="ibPendingResent" role="status" className="rounded-md bg-muted px-2 py-1.5 text-sm">
          {t('ib.assumed.resultResent')}
        </p>
      )}
      {summary && <IbConfirmAllSummary result={summary.result} rows={summary.rows} />}
      {days.map((day) => (
        <div key={day.date}>{renderDay(day, dayRows(day))}</div>
      ))}
      {others.map((g) => {
        // The warning of the fill dialog for a typed fill of that date: the same decision (`warnDayOf`), made for the section's rows.
        const warn = settlesDay(g.rows) ? warnDayOf(warnDays, g.date) : null;
        return (
          <section key={g.date} data-testid={`ibPendingDay-${g.date}`} className="space-y-2">
            <h3 className="text-sm font-semibold tabular-nums">{t('ib.pendingRows.dayHead', { date: isoDate(g.date) })}</h3>
            {warn !== null && (
              <p data-testid={`${warn.assumedFills === null ? 'ibPendingSettlesOpen' : 'ibPendingReplaces'}-${g.date}`} className="text-sm text-warning">
                {t(warn.assumedFills === null ? 'ib.pendingRows.settlesOpen' : 'ib.pendingRows.replaces')}
              </p>
            )}
            {table(g.rows)}
          </section>
        );
      })}
      {keepAsk && (
        <KeepImagePrompt
          action={keepAsk.action}
          onDecide={(keep) => {
            closeAsk();
            void decide(keepAsk.row, keepAsk.action, keep ? true : undefined);
          }}
          onDismiss={closeAsk}
        />
      )}
      {editing && (
        <IbPendingRowDialog
          runId={runId}
          costPpm={costPpm}
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={saved}
          onStale={(message) => void settle(message)}
        />
      )}
    </div>
  );
}
