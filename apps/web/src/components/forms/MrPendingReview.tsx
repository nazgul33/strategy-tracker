// The mean-reversion waiting rows and open corrections on the pending review (spec D18, D30, D-MR3 to D-MR5): each run's rows and
// corrections against its booked fills, ticked and written by "Confirm checked", with a bucket picker, Edit and Reject on every row and
// Dismiss on a correction. With `runId` it is a run's own Pending tab; without, the view of every MR run (the MR Pending page), a head per
// run. It reads its own view, again after each of its actions, on a changed `refreshKey` and when the window is looked at again; the page of
// every run reads the runs' costs once beside it.
// A reject asks first whether to keep the screenshot (`useKeepAsk`). A re-read of the view, whatever started it, rests every box and link.
import { useState } from 'react';
import { ApiError, api } from '../../api';
import { errorText, isSplitRefusal } from '../../errortext';
import { useT } from '../../i18n';
import { useAsync, useRefreshOnFocus } from '../hooks';
import { PendingReview } from '../pending/PendingReview';
import { useKeepAsk } from '../pending/useKeepAsk';
import { usePendingActions } from '../pending/usePendingActions';
import { usePendingView } from '../pending/usePendingView';
import { Button, ErrorNote, Spinner } from '../ui';
import { KeepImagePrompt } from './KeepImagePrompt';
import { PendingReviewDialog } from './PendingReviewDialog';
import { mrReviewAdapter, type MrReviewRow } from './mrReviewAdapter';

export interface MrPendingReviewProps {
  /** A run's own tab: only that run, with no run head. Absent: every MR run with something waiting, a head each. */
  runId?: number;
  /** With `runId`: the run's cost, for the automatic fee the edit dialog shows. Without, the costs are read with the view. */
  costPpm?: number;
  /** A changed key reads the view again, in place: the ticks, the picks and an open dialog stay. */
  refreshKey?: number;
  /** A row was decided or edited, or a press is over: the run page's other figures are old. */
  onChanged?: () => void;
  /** A press of "Confirm checked" begins (true) and is over (false): the page's own buttons rest in between. */
  onBusyChange?: (busy: boolean) => void;
}

export function MrPendingReview({ runId, costPpm, refreshKey, onChanged = () => {}, onBusyChange }: MrPendingReviewProps) {
  const t = useT();
  const { data, error, loading, reading, read } = usePendingView(() => api.pendingView(runId), [runId], refreshKey);
  // The page of every run has no run of its own to take the cost from: the runs are read once, as the page opens, for the automatic fee the
  // edit dialog shows. A list that fails only costs the dialog that amount.
  const { data: runList } = useAsync(() => (runId === undefined ? api.listRuns() : Promise.resolve([])), [runId]);
  const [editing, setEditing] = useState<MrReviewRow | null>(null);
  // A press of the view runs, its re-reads included.
  const [pressing, setPressing] = useState(false);
  // Per run, the left keys its last press refused `choose-bucket`.
  const [unsure, setUnsure] = useState<ReadonlyMap<number, readonly string[]>>(new Map());
  const { busy, panelError, setPanelError, acting, clearNotes, refresh, exclusive, settle } = usePendingActions(read, onChanged);

  /** Runs one request, words a failure in the panel (`handled`: the words of a row or correction decided elsewhere), then reads the view again. */
  const act = (who: number, request: () => Promise<unknown>, handled: string) =>
    exclusive(who, async () => {
      clearNotes();
      try {
        await request();
      } catch (err) {
        const decided = err instanceof ApiError && err.status === 409 && err.code !== 'run-closed' && !isSplitRefusal(err);
        setPanelError(decided ? t(handled) : errorText(err, t, 'fillErr'));
      }
      await refresh();
    });
  const { keepAsk, asking, ask, closeAsk, choose } = useKeepAsk<MrReviewRow>(acting, (row, _action, keepImage) =>
    act(row.id, () => api.rejectPending(row.id, keepImage), 'pendingAlreadyHandled'),
  );
  // A tab left open shows what was waiting then: looked at again, it reads what waits now (a screenshot sent by Telegram since).
  useRefreshOnFocus(() => {
    if (!pressing && !acting.current && !loading) void read();
  });

  const failure = error === undefined ? null : (
    <div className="flex items-center gap-3">
      <ErrorNote message={errorText(error, t, 'fillErr')} />
      <Button onClick={() => void read()}>{t('retry')}</Button>
    </div>
  );
  if (loading) return <Spinner />;
  if (data === undefined) return failure;

  const runOf = (id: number) => data.runs.find((run) => run.runId === id);
  const adapter = mrReviewAdapter({
    t,
    tickerOf: (id) => (runId === undefined ? (runOf(id)?.ticker ?? null) : null),
    chooseBucket: new Set([...unsure.values()].flat()),
    onEdit: (row) => {
      if (!asking.current && !acting.current) setEditing(row);
    },
    onReject: (row) => ask(row, 'reject'),
    onDismiss: (id) => {
      if (!asking.current) void act(-id, () => api.dismissCorrection(id), 'correctionAlreadyHandled');
    },
    onAnswer: (id, result) =>
      setUnsure((before) => new Map(before).set(id, result.days.flatMap((day) => day.refused.filter((r) => r.error === 'choose-bucket').map((r) => r.key)))),
  });
  const head = (run: (typeof data.runs)[number]) => (
    <>
      <a href={`#/mr/${run.runId}`} className="font-medium text-primary hover:underline">
        {run.name}
      </a>
      {run.status === 'closed' && <span className="ml-2">{t('pendingRunClosed')}</span>}
    </>
  );
  const acted = busy !== null || reading;

  return (
    <div data-testid="mrPendingReview" className="space-y-3">
      {failure}
      {panelError !== null && (
        <div data-testid="mrPendingPanelError">
          <ErrorNote message={panelError} />
        </div>
      )}
      <PendingReview
        runs={data.runs.map((run) => (runId === undefined ? { runId: run.runId, head: head(run), groups: run.groups } : { runId: run.runId, groups: run.groups }))}
        today={data.today}
        adapter={adapter}
        reread={read}
        reading={acted || failure !== null}
        onPressed={() => {
          clearNotes();
          onChanged();
        }}
        onBusyChange={(on) => {
          setPressing(on);
          onBusyChange?.(on);
        }}
      />
      {keepAsk && <KeepImagePrompt action={keepAsk.action} onDecide={choose} onDismiss={closeAsk} />}
      {editing && (
        <PendingReviewDialog
          row={editing}
          ticker={runOf(editing.runId)?.ticker ?? ''}
          costPpm={runId === undefined ? runList?.find((run) => run.id === editing.runId)?.costPpm : costPpm}
          onClose={() => setEditing(null)}
          onSaved={() => void settle()}
          onStale={(message) => void settle(message)}
        />
      )}
    </div>
  );
}
