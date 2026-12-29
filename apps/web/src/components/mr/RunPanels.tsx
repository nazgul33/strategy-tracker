// Tab panels for the run detail page: each one owns its own fetch so tab
// switches stay cheap and a panel-level failure never blanks the whole page.
import { useEffect, useRef, useState } from 'react';

import { api, ApiError, NetworkError, type BucketDto, type FillDto } from '../../api';
import { useAsync } from '../hooks';
import { MrDaysAllButton, MrDaysPager, useDayFold } from './DayGroups';
import { fillDays } from './fillDays';
import { MrFillTable } from './FillTable';
import { MrFillDialog } from './FillDialog';
import { MrMoveFillsDialog, type MovedFills } from './MoveFillsDialog';
import { MrMoveFillsResult } from './MoveFillsResult';
import { MrRecalcResultModal, type RecalcResult } from './RecalcSummary';
import { PanelState } from '../NotificationsPanel';
import { Button, ErrorNote, Modal, Spinner } from '../ui';
import { useT } from '../../i18n';
import { errorText } from '../../errortext';

export function MrFillsPanel({
  runId,
  costPpm,
  closedIndexes = [],
  buckets = [],
  runClosed = false,
  refreshKey,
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
  /** A change re-reads the list silently, keeping what is open and shown. */
  refreshKey?: number;
  onMutated?: () => void;
}) {
  const t = useT();
  const { data, error, loading, reload } = useAsync(() => api.listFills(runId), [runId]);
  const seenKey = useRef(refreshKey);
  useEffect(() => {
    if (seenKey.current === refreshKey) return;
    seenKey.current = refreshKey;
    void reload();
  }, [refreshKey, reload]);
  const days = fillDays(data ?? []);
  const fold = useDayFold(days.map((d) => d.date));
  const shownDays = days.slice(0, fold.shown);
  // The lines of several fills that show their pieces, by `fillLineKey`.
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(new Set());
  const toggleLine = (key: string) =>
    setOpenLines((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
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
      {/* The dialogs stay outside this box: its spacing would push their overlays down. */}
      <div className="space-y-3">
        {days.length > 0 && (
          <div className="flex justify-end gap-2">
            {canMove && (
              <Button id="fillsMove" onClick={() => setMove({})}>
                {t('move.open')}
              </Button>
            )}
            <MrDaysAllButton fold={fold} shownDates={shownDays.map((d) => d.date)} />
          </div>
        )}
        <MrFillTable
          days={shownDays}
          isOpen={fold.isOpen}
          onToggle={fold.toggle}
          isLineOpen={(key) => openLines.has(key)}
          onToggleLine={toggleLine}
          onEdit={runClosed ? undefined : setEdit}
          deletableIds={deletableIds}
          onDelete={runClosed ? undefined : (f) => setConfirmDel(f)}
          onMove={canMove ? (f) => setMove({ bucket: f.bucketIdx, fillId: f.id }) : undefined}
        />
        <MrDaysPager fold={fold} all={days.length} />
      </div>
      {move && (
        <MrMoveFillsDialog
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
        <MrMoveFillsResult
          moved={moved}
          onClose={() => {
            setMoved(null);
            onMutated?.();
          }}
        />
      )}
      {edit && (
        <MrFillDialog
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
        <MrRecalcResultModal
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
