// The VR waiting rows on the pending review (spec D28, D30, D31): each run's rows against its booked fills, ticked and booked by "Confirm
// checked", with Edit and Reject on every row; under the view, each run's collapsible Rejected and Set aside lists. `VrPendingReview` is the
// view of one run or of several (the VR Pending page); `VrPendingPanel` is the Pending tab of a run, which reads its own view.
// A first read of a run's view that fails keeps the lists: the run's block says so with Retry over them.
// The view is read again when the window is looked at again. A reject asks first whether to keep the screenshot (`useKeepAsk`). A re-read of the view, whatever started it, rests every box and button,
// and a press of "Confirm checked" rests the lists too until it is over.
import { useState, type ReactNode } from 'react';
import { vrApi } from '../../api.vr';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { KeepImagePrompt } from '../forms/KeepImagePrompt';
import { useRefreshOnFocus } from '../hooks';
import { PendingReview } from '../pending/PendingReview';
import type { ViewGroupWire } from '../pending/pendingViewTypes';
import { useKeepAsk } from '../pending/useKeepAsk';
import { usePendingView } from '../pending/usePendingView';
import { Button, ErrorNote, Spinner } from '../ui';
import type { VrPanelProps } from './VrFillsPanel';
import { VrPendingDialog } from './VrPendingDialog';
import { VrRejectedList } from './VrRejectedList';
import { VrSetAsideList } from './VrSetAsideList';
import { useVrPendingActions } from './useVrPendingActions';
import { vrReviewAdapter, type VrReviewRow } from './vrReviewAdapter';

export interface VrPendingReviewRun {
  runId: number;
  /** In the group heads and the run's title; null leaves it out. */
  ticker: string | null;
  /** The fee rate the edit dialog shows the automatic fee with. */
  costPpm: number;
  /** A closed run's lists offer no way back to waiting; its boxes are greyed by the server. */
  closed: boolean;
  groups: ViewGroupWire[];
  /** What the read of this run's view threw: the run has no groups, and its block says so with Retry over its lists. */
  viewError?: unknown;
  /** A page of several runs: what it says of the run in the run's head of the view. Absent on a run's own tab. */
  head?: ReactNode;
  /** With `head`: the run's name over its lists. */
  name?: ReactNode;
}

export interface VrPendingReviewProps {
  runs: VrPendingReviewRun[];
  /** What the last read of the view threw; the groups on screen are then the last ones read, and nothing can be ticked or pressed. */
  error: unknown;
  read: () => Promise<void>;
  reading: boolean;
  /** Counts the reads of the view that ended: the lists read again with it. */
  reads: number;
  /** A row was decided or a press is over: the page's other figures are old. */
  onChanged: () => void;
  /** A press of "Confirm checked" begins (true) and is over (false): the page's own buttons rest in between. */
  onBusyChange?: (busy: boolean) => void;
}

export function VrPendingReview({ runs, error, read, reading, reads, onChanged, onBusyChange }: VrPendingReviewProps) {
  const t = useT();
  const [editing, setEditing] = useState<VrReviewRow | null>(null);
  // A press of the view runs, its re-reads included: the lists rest, as the view rests while one of their rows is acted on.
  const [pressing, setPressing] = useState(false);
  const { busy, acting, panelError, clearNotes, reject, restore, bringBack, settle } = useVrPendingActions(read, onChanged);
  const { keepAsk, asking, ask, closeAsk, choose } = useKeepAsk<VrReviewRow>(acting, (row, _action, keepImage) => reject(row, keepImage));
  const runOf = (runId: number) => runs.find((run) => run.runId === runId);
  // Looked at again, the view is read again, as MR's is: a row dated after today can be ticked once New York midnight has passed.
  useRefreshOnFocus(() => {
    if (!pressing && !acting.current) void read();
  });

  const adapter = vrReviewAdapter({
    t,
    tickerOf: (runId) => runOf(runId)?.ticker ?? null,
    onEdit: (row) => {
      if (!asking.current && !acting.current) setEditing(row);
    },
    onReject: (row) => ask(row, 'reject'),
  });

  const failed = error !== undefined;
  const acted = busy !== null || reading;
  const blocked = acted || pressing;
  // A waiting or rejected row's id is positive; a set-aside read's busy key is its negative.
  const busyRow = typeof busy === 'number' && busy > 0 ? busy : null;
  const busyRead = typeof busy === 'number' && busy < 0 ? -busy : null;

  return (
    <>
      {failed && (
        <div className="mb-3 flex items-center gap-3">
          <ErrorNote message={errorText(error, t, 'vrErr')} />
          <Button onClick={() => void read()}>{t('retry')}</Button>
        </div>
      )}
      {panelError !== null && (
        <div data-testid="vrPendingPanelError" className="mb-3">
          <ErrorNote message={panelError} />
        </div>
      )}
      {runs.some((run) => run.viewError === undefined) && (
        <PendingReview
          // A run with nothing waiting has no head in the view; its lists stay below.
          runs={runs.filter((run) => run.groups.length > 0).map(({ runId, head, groups }) => (head === undefined ? { runId, groups } : { runId, head, groups }))}
          adapter={adapter}
          reread={read}
          reading={acted || failed}
          onPressed={() => {
            clearNotes();
            onChanged();
          }}
          onBusyChange={(on) => {
            setPressing(on);
            onBusyChange?.(on);
          }}
        />
      )}
      {runs.map((run) => {
        const failedRead =
          run.viewError === undefined ? null : (
            <div data-testid={`vrPendingRunError-${run.runId}`} className="mb-3 flex items-center gap-3">
              <ErrorNote message={errorText(run.viewError, t, 'vrErr')} />
              <Button disabled={blocked} onClick={() => void read()}>
                {t('retry')}
              </Button>
            </div>
          );
        const lists = (
          <>
            <VrRejectedList runId={run.runId} refreshKey={reads} closed={run.closed} busy={blocked} busyRow={busyRow} onRestore={(row) => void restore(run.runId, row)} />
            <VrSetAsideList runId={run.runId} refreshKey={reads} closed={run.closed} busy={blocked} busyRead={busyRead} onBringBack={(row) => void bringBack(run.runId, row)} />
          </>
        );
        if (run.head === undefined) {
          return (
            <div key={run.runId}>
              {failedRead}
              {lists}
            </div>
          );
        }
        return (
          <section key={run.runId} data-testid={`vrPendingRun-${run.runId}`} className="mt-4 border-t border-border pt-3">
            <div className="text-sm">{run.name}</div>
            {failedRead}
            {lists}
          </section>
        );
      })}
      {keepAsk && <KeepImagePrompt action={keepAsk.action} onDecide={choose} onDismiss={closeAsk} />}
      {editing && (
        <VrPendingDialog
          runId={editing.runId}
          costPpm={runOf(editing.runId)?.costPpm ?? 0}
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void settle()}
          onStale={(message) => void settle(message)}
        />
      )}
    </>
  );
}

// A changed `refreshKey` reads the view again in place (silent: the ticks, the result of the last press and an open dialog stay).
export function VrPendingPanel({
  runId,
  costPpm,
  onChanged,
  refreshKey,
  closed = false,
  ticker = null,
}: Pick<VrPanelProps, 'runId' | 'costPpm' | 'onChanged' | 'closed'> & { refreshKey?: number; ticker?: string | null }) {
  const t = useT();
  const { data, error, loading, reading, reads, read } = usePendingView(() => vrApi.pendingView(runId), [runId], refreshKey);

  const body = () => {
    if (loading) return <Spinner />;
    return (
      <VrPendingReview
        runs={[{ runId, ticker, costPpm, closed, groups: data?.groups ?? [], ...(data === undefined ? { viewError: error } : {}) }]}
        error={data === undefined ? undefined : error}
        read={read}
        reading={reading}
        reads={reads}
        onChanged={onChanged}
      />
    );
  };

  return (
    <div data-testid="vrPendingPanel" data-run-id={runId}>
      {body()}
    </div>
  );
}
