// Tab panels for the run detail page: each one owns its own fetch so tab
// switches stay cheap and a panel-level failure never blanks the whole page.
import { useState } from 'react';

import { api, ApiError, NetworkError, type BucketDto, type FillDto } from '../api';
import { useAsync } from '../components/hooks';
import { FillTable } from './FillTable';
import { FillDialog } from './forms/FillDialog';
import { MoveFillsDialog, type MovedFills } from './forms/MoveFillsDialog';
import { MoveFillsResult } from './MoveFillsResult';
import { RecalcResultModal, type RecalcResult } from './RecalcSummary';
import { NoticeList } from './NoticeList';
import { OrderTable } from './OrderTable';
import { Button, ErrorNote, Input, Modal, Select, Spinner } from './ui';
import { useT } from '../i18n';
import { errorText } from '../errortext';
import { CANCEL_REASONS, enumLabelKey } from '../viewmodels';

function PanelState({ error, onRetry }: { error: string; onRetry: () => void }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3">
      <ErrorNote message={error} />
      <Button onClick={onRetry}>{t('retry')}</Button>
    </div>
  );
}

/** A closed run is a record: the server refuses an order cancel, so no Cancel action is offered. */
export function OrdersPanel({ runId, runClosed = false }: { runId: number; runClosed?: boolean }) {
  const t = useT();
  const [date, setDate] = useState('');
  const { data, error, loading, reload } = useAsync(() => api.listOrders(runId, date || undefined), [runId, date]);
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [reason, setReason] = useState<string>(CANCEL_REASONS[0]);
  const [busy, setBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const submitCancel = async () => {
    if (cancelId === null) return;
    setBusy(true);
    setCancelError(null);
    try {
      await api.cancelOrder(runId, cancelId, reason);
      setCancelId(null);
      await reload();
    } catch (err) {
      // the run closed since the page was read: worded as the closed run, not as a failed cancel
      setCancelError(err instanceof ApiError && err.code === 'run-closed' ? errorText(err, t) : t('cancelFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t('orderFilterDate')}
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        {date !== '' && (
          <Button onClick={() => setDate('')}>{t('all')}</Button>
        )}
      </div>
      {loading ? (
        <Spinner />
      ) : error ? (
        <PanelState error={error} onRetry={() => void reload()} />
      ) : (
        <OrderTable orders={data ?? []} onCancel={runClosed ? undefined : setCancelId} />
      )}
      {cancelId !== null && (
        <Modal title={t('cancelOrder')} onClose={() => setCancelId(null)} closeOnEscape={false}>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('orderColReason')}
            <Select value={reason} onChange={(e) => setReason(e.target.value)}>
              {CANCEL_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(enumLabelKey('cancelReason', r))}
                </option>
              ))}
            </Select>
          </label>
          {cancelError !== null && (
            <div className="mt-3">
              <ErrorNote message={cancelError} />
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setCancelId(null)}>{t('close')}</Button>
            <Button variant="danger" busy={busy} onClick={() => void submitCancel()}>
              {t('cancelOrder')}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function FillsPanel({
  runId,
  costPpm,
  closedIndexes = [],
  buckets = [],
  runClosed = false,
  onMutated,
}: {
  runId: number;
  costPpm?: number;
  /** Indexes of the run's closed buckets (warn before touching their fills). */
  closedIndexes?: number[];
  /** The run's buckets: the Move fills dialog lists them as targets (omit to hide the move actions). */
  buckets?: BucketDto[];
  /** A closed run is a record: the server refuses every fill write, so the Edit, Delete and Move actions are hidden. */
  runClosed?: boolean;
  onMutated?: () => void;
}) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.listFills(runId), [runId]);
  const [edit, setEdit] = useState<FillDto | null>(null);
  const [confirmDel, setConfirmDel] = useState<FillDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [delError, setDelError] = useState<string | null>(null);
  // Booked cash delta from the last row delete; while set, the shared result
  // modal holds onMutated back until it is dismissed (null = none).
  const [delResult, setDelResult] = useState<RecalcResult | null>(null);
  // The Move fills dialog (the 0-based bucket and the fill to start from, when opened from a row) and the
  // result of a move; like a delete's cash result, it holds onMutated back until it is dismissed.
  const [move, setMove] = useState<{ bucket?: number; fillId?: number } | null>(null);
  const [moved, setMoved] = useState<MovedFills | null>(null);

  const submitDelete = async () => {
    if (!confirmDel) return;
    setBusy(true);
    setDelError(null);
    try {
      const res = await api.deleteFill(runId, confirmDel.id);
      setConfirmDel(null);
      await reload();
      if (res.deltaCents !== 0) setDelResult({ deltaCents: res.deltaCents });
      else onMutated?.();
    } catch (err) {
      setDelError(err instanceof ApiError || err instanceof NetworkError ? errorText(err, t, 'fillErr') : t('dialog.deleteFailed'));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner />;
  if (error) return <PanelState error={error} onRetry={() => void reload()} />;
  const fills = data ?? [];
  // One deletable fill per bucket: the newest (max id) row of that bucket —
  // the server only accepts deleting a bucket's last fill. The list from
  // GET /fills is id-ascending, so the last row seen per bucket wins.
  const newestPerBucket = new Map<number, number>();
  for (const f of fills) newestPerBucket.set(f.bucketIdx, f.id);
  const deletableIds = new Set(newestPerBucket.values());
  const canMove = !runClosed && buckets.length > 1 && fills.length > 0;
  return (
    <>
      {canMove && (
        <div className="mb-3 flex justify-end">
          <Button id="fillsMove" onClick={() => setMove({})}>
            {t('move.open')}
          </Button>
        </div>
      )}
      <FillTable
        fills={fills}
        onEdit={runClosed ? undefined : setEdit}
        deletableIds={deletableIds}
        onDelete={runClosed ? undefined : (f) => setConfirmDel(f)}
        onMove={canMove ? (f) => setMove({ bucket: f.bucketIdx, fillId: f.id }) : undefined}
      />
      {move && (
        <MoveFillsDialog
          runId={runId}
          fills={fills}
          buckets={buckets}
          initialBucket={move.bucket}
          initialFillId={move.fillId}
          onClose={() => setMove(null)}
          onMoved={(m) => {
            setMove(null);
            setMoved(m);
            void reload();
          }}
        />
      )}
      {moved !== null && (
        <MoveFillsResult
          moved={moved}
          onClose={() => {
            setMoved(null);
            onMutated?.();
          }}
        />
      )}
      {edit && (
        <FillDialog
          runId={runId}
          costPpm={costPpm}
          fill={edit}
          deletable={deletableIds.has(edit.id)}
          bucketClosed={closedIndexes.includes(edit.bucketIdx)}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            void reload();
            onMutated?.();
          }}
        />
      )}
      {confirmDel && (
        <Modal title={t('dialog.delete')} onClose={() => setConfirmDel(null)}>
          <p className="text-sm">{t('dialog.deleteWarning', { n: confirmDel.shares })}</p>
          {closedIndexes.includes(confirmDel.bucketIdx) && (
            <p className="mt-2 rounded-md bg-warning/10 px-2 py-1.5 text-sm text-warning">{t('closedFillWarning')}</p>
          )}
          {delError !== null && (
            <div className="mt-3">
              <ErrorNote message={delError} />
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button onClick={() => setConfirmDel(null)}>{t('cancel')}</Button>
            <Button variant="danger" busy={busy} onClick={() => void submitDelete()}>
              {t('dialog.deleteConfirm')}
            </Button>
          </div>
        </Modal>
      )}
      {delResult !== null && (
        <RecalcResultModal
          result={delResult}
          onClose={() => {
            setDelResult(null);
            onMutated?.();
          }}
        />
      )}
    </>
  );
}

export function NotificationsPanel({ runId, highlightId }: { runId: number; highlightId?: number }) {
  const { data, error, loading, reload } = useAsync(() => api.listNotifications(runId), [runId]);
  if (loading) return <Spinner />;
  if (error) return <PanelState error={error} onRetry={() => void reload()} />;
  return <NoticeList notifications={data ?? []} highlightId={highlightId} />;
}
