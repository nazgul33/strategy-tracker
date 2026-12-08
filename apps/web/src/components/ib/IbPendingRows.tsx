// The screenshot fills of an IB run that wait for the owner's decision, shown on the Pending tab by the day they are dated.
// It reads the list once and draws each assumed day through `renderDay`, with that day's waiting rows under it; the days that
// have waiting rows but are not assumed come after, each in a section of its own. Confirm all sits above the first group.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ibApi } from '../../api.ib';
import type { IbPendingDto } from '../../api.ib.pending.types';
import type { IbAssumedDayDto } from '../../api.ib.types';
import { isoDate } from '../../format';
import { useT } from '../../i18n';
import { KeepImagePrompt } from '../forms/KeepImagePrompt';
import { useAsync } from '../hooks';
import { Button, ErrorNote } from '../ui';
import { warnDayOf, type IbWarnDay } from './ibFillWarning';
import { IbConfirmAllSummary } from './IbConfirmAllSummary';
import { IbEarlyLossStep } from './IbEarlyLossStep';
import { IbPendingRowDialog } from './IbPendingRowDialog';
import { IbPendingRowTable } from './IbPendingRowTable';
import { groupPendingByDay, leftByConfirmAll, orderLineText, settlesDay, unmatchedFilled } from './ibPendingRowText';
import { resentText } from './ibText';
import { useIbPendingActions } from './useIbPendingActions';
import { useKeepAsk } from './useKeepAsk';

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
  /** Told when a row action or Confirm all starts: the panel drops the notes of its earlier results. */
  onAction?: () => void;
  /** Draws an assumed day: its head and orders, with `rows` (its waiting fills; null when none wait) under them. */
  renderDay: (day: IbAssumedDayDto, rows: ReactNode) => ReactNode;
}

export function IbPendingRows({ runId, costPpm, days, onChanged, refreshKey, warnDays = [], disabled = false, onBusyChange, onAction, renderDay }: IbPendingRowsProps) {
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
  const { busy, rowErrors, setRowErrors, summary, panelError, resent, acting, decide, confirmAll, settle, dialog, earlyLoss } = useIbPendingActions(
    runId,
    data ?? [],
    read,
    onChanged,
    onAction,
  );
  const { keepAsk, asking, ask, closeAsk, choose } = useKeepAsk(acting, decide);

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
  const table = (list: IbPendingDto[]) => (
    <IbPendingRowTable
      rows={list}
      busy={blocked}
      busyRow={typeof busy === 'number' ? busy : null}
      rowErrors={rowErrors}
      warnDays={warnDays}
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
        {table(list)}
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
      {resent !== null && (
        <p data-testid="ibPendingResent" role="status" className="rounded-md bg-muted px-2 py-1.5 text-sm">
          {resentText(t, resent)}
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
          onDecide={choose}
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
      {dialog}
      {earlyLoss !== null && <IbEarlyLossStep dates={earlyLoss.dates} deleting={false} busy={earlyLoss.busy} onAccept={earlyLoss.accept} onCancel={earlyLoss.cancel} />}
    </div>
  );
}
