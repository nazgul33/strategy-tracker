// The pending review of an IB run's Pending tab (spec D28, D30, D31): the run's waiting rows and its assumed days, one group per day, against
// the fills booked on those days; ticked and written by "Confirm checked", with Edit and Reject on every row and "Edit and book" on an assumed
// day. It reads its own view, and with it the list of the waiting rows: the edit dialog needs the order kind saved on a row, and a row's notes
// the order it matches, which the view does not carry. A list that cannot be read costs only those: the view stays, Edit is off and says why.
// A reject asks first whether to keep the screenshot (`useKeepAsk`); a press asks before a cycle end, an early take-profit that would stop
// counting and a move of later fills (`useIbAsk`). A re-read of the view, whatever started it, rests every box and button.
import { useEffect, useId, useState } from 'react';
import { ibApi } from '../../api.ib';
import type { IbPendingDto } from '../../api.ib.pending.types';
import type { IbAssumedDayDto, IbAssumedFlag, IbRunDetailDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { KeepImagePrompt } from '../forms/KeepImagePrompt';
import { PendingReview } from '../pending/PendingReview';
import { useKeepAsk } from '../pending/useKeepAsk';
import { usePendingView } from '../pending/usePendingView';
import { Button, ErrorNote, Spinner } from '../ui';
import { assumedFlagText } from './ibAssumedText';
import { warnDayOf } from './ibFillWarning';
import { IbPendingRowDialog } from './IbPendingRowDialog';
import { ibReviewAdapter, type IbReviewRow } from './ibReviewAdapter';
import { resentText, type IbResent } from './ibText';
import { useIbAsk } from './useIbAsk';
import { useIbPendingActions } from './useIbPendingActions';

export interface IbPendingReviewProps {
  runId: number;
  /** The run as the page read it: its ticker, its assumed days ("Edit and book", a flag's words) and the days a fill with no order kind settles. */
  detail: IbRunDetailDto;
  /** A changed key reads the view again, in place: the panel settled or undid a settle. */
  refreshKey: number;
  /** The panel settles or undoes: nothing of the view works. */
  disabled: boolean;
  /** A press, a row action or a read of the view starts and ends: the panel's settle buttons wait for it. */
  onBusyChange: (busy: boolean) => void;
  /** A press or a row action starts: the panel drops the notes of its earlier results. */
  onAction: () => void;
  /** A row was decided or a press is over (the books, the counts and the assumed days may have changed): the page reads the run again. */
  onChanged: () => void;
  onEditAndBook: (day: IbAssumedDayDto) => void;
}

export function IbPendingReview({ runId, detail, refreshKey, disabled, onBusyChange, onAction, onChanged, onEditAndBook }: IbPendingReviewProps) {
  const t = useT();
  const { data, error, loading, reading, read } = usePendingView(
    async () => {
      // `rows` is null when the list could not be read: the view does not wait on it.
      const [view, rows] = await Promise.all([ibApi.pendingView(runId), ibApi.listPending(runId).catch(() => null)]);
      return { ...view, rows };
    },
    [runId],
    refreshKey,
  );
  const [editing, setEditing] = useState<IbPendingDto | null>(null);
  // A press of the view runs, its re-reads and questions included.
  const [pressing, setPressing] = useState(false);
  // What the last press said of the changed orders; null when it sent none.
  const [resent, setResent] = useState<IbResent | null>(null);
  const { busy, acting, panelError, clearNotes, reject, settle } = useIbPendingActions(runId, read, onChanged, onAction, () => setResent(null));
  const { keepAsk, asking, ask, closeAsk, choose } = useKeepAsk<IbReviewRow>(acting, (row, _action, keepImage) => reject(row, keepImage));
  const asks = useIbAsk();
  const listNoteId = useId();

  const acted = busy !== null || reading;
  const resting = acted || pressing;
  useEffect(() => {
    onBusyChange(resting);
  }, [resting, onBusyChange]);

  if (loading) return <Spinner />;
  const failure = error === undefined ? null : (
    <div className="flex items-center gap-3">
      <ErrorNote message={errorText(error, t, 'ibErr')} />
      <Button onClick={() => void read()}>{t('retry')}</Button>
    </div>
  );
  if (data === undefined) return failure;

  const { rows } = data;
  const days = detail.plan.assumedDays;
  const earlyAssumed = (detail.plan.early ?? []).filter((e) => e.why === 'assumed');
  const adapter = ibReviewAdapter({
    t,
    tickerOf: () => detail.run.ticker,
    assumedDay: (_runId, day) => days.find((d) => d.date === day) ?? null,
    flagText: (_runId, day, flag) =>
      flag === 'misfit' && detail.plan.blocked === 'split-books'
        ? t('ib.assumed.flag.misfitSplit')
        : assumedFlagText(t, flag as IbAssumedFlag, earlyAssumed.find((e) => e.date === day)),
    closePending: (_runId, day) => detail.plan.notCountedYet === day,
    settles: (_runId, day) => warnDayOf(detail.warnDays, day)?.date ?? null,
    matchedOrder: (_runId, rowId) => rows?.find((r) => r.id === rowId)?.order ?? null,
    editOff: rows === null ? listNoteId : undefined,
    busy: disabled || resting,
    onEditAndBook,
    onEdit: (row) => {
      if (asking.current || acting.current || rows === null) return;
      const stored = rows.find((r) => r.id === row.id);
      // The list no longer has the row (it was decided since the view was read): the panel says so and the view is read again.
      if (stored === undefined) void settle(t('ibErr.ib-not-pending'));
      else setEditing({ ...stored, filledOn: row.filledOn });
    },
    onReject: (row) => ask(row, 'reject'),
    ask: asks.ask,
    onPress: (again) => {
      if (again) return;
      asks.reset();
      clearNotes();
    },
    // The newest press that sent the orders again says whether they were delivered.
    onAnswer: (result) => {
      if (result.resent === true) setResent({ resent: true, delivered: result.delivered === true });
    },
  });

  return (
    <div data-testid="ibPendingReview" className="space-y-3">
      {failure}
      {panelError !== null && (
        <div data-testid="ibPendingPanelError">
          <ErrorNote message={panelError} />
        </div>
      )}
      {rows === null && (
        <p data-testid="ibPendingListFailed" className="flex flex-wrap items-center gap-3 text-sm text-warning">
          <span id={listNoteId}>{t('pendingView.ib.listFailed')}</span>
          <Button disabled={disabled || resting} onClick={() => void read()}>
            {t('retry')}
          </Button>
        </p>
      )}
      {resent !== null && (
        <p data-testid="ibPendingResent" role="status" className="rounded-md bg-muted px-2 py-1.5 text-sm">
          {resentText(t, resent)}
        </p>
      )}
      <PendingReview
        runs={[{ runId, groups: data.groups }]}
        today={data.today}
        adapter={adapter}
        reread={read}
        reading={acted || disabled || failure !== null}
        onPressed={onChanged}
        onBusyChange={setPressing}
      />
      {keepAsk && <KeepImagePrompt action={keepAsk.action} onDecide={choose} onDismiss={closeAsk} />}
      {editing && (
        <IbPendingRowDialog
          runId={runId}
          costPpm={detail.cycle.costPpm}
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void settle()}
          onStale={(message) => void settle(message)}
        />
      )}
      {asks.dialogs}
    </div>
  );
}
