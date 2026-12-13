// Pending tab of a VR run: fills read from screenshots that wait for the owner's decision.
// Edit, Confirm and Reject per row, and Confirm all above the table (its preview opens first); a collapsible Rejected list below it. A re-read of the list, whatever started it,
// blocks every button. A closed run takes no writes: only Reject stays.
import { useState } from 'react';
import { vrApi } from '../../api.vr';
import type { VrPendingDto } from '../../api.vr.types';
import { useT } from '../../i18n';
import { usePendingList } from '../pending/usePendingList';
import { Button, EmptyNote, ErrorNote, Spinner } from '../ui';
import { VrConfirmAllDialog } from './VrConfirmAllDialog';
import { VrConfirmAllSummary } from './VrConfirmAllSummary';
import type { VrPanelProps } from './VrFillsPanel';
import { VrPendingDialog } from './VrPendingDialog';
import { VrPendingRowTable } from './VrPendingRowTable';
import { VrRejectedList } from './VrRejectedList';
import { useVrPendingActions } from './useVrPendingActions';

// A changed `refreshKey` re-reads the list in place (silent: a Confirm all summary and an open dialog stay).
export function VrPendingPanel({
  runId,
  costPpm,
  onChanged,
  refreshKey,
  closed = false,
}: Pick<VrPanelProps, 'runId' | 'costPpm' | 'onChanged' | 'closed'> & { refreshKey?: number }) {
  const t = useT();
  const { data, error, loading, reading, reads, read } = usePendingList(() => vrApi.listPending(runId), [runId], refreshKey);
  const [editing, setEditing] = useState<VrPendingDto | null>(null);
  const { busy, rowErrors, setRowErrors, summary, panelError, preview, decide, restore, openPreview, cancelPreview, confirmPreview, settle } = useVrPendingActions(runId, read, onChanged);

  const saved = () => {
    if (editing) setRowErrors((prev) => ({ ...prev, [editing.id]: '' }));
    void settle();
  };

  const blocked = busy !== null || reading;
  const rows = error === undefined ? (data ?? []) : [];

  const body = () => {
    if (loading) return <Spinner />;
    return (
      <>
        {error !== undefined && (
          <div className="mb-3 flex items-center gap-3">
            <ErrorNote message={error} />
            <Button onClick={() => void read()}>{t('retry')}</Button>
          </div>
        )}
        {!closed && (
          <div className="mb-3 flex justify-end">
            <Button
              variant="primary"
              data-testid="vrPendingConfirmAll"
              busy={busy === 'all' && preview === null}
              disabled={blocked || rows.length === 0}
              onClick={() => void openPreview()}
            >
              {t('vr.pendingConfirmAll')}
            </Button>
          </div>
        )}
        {panelError !== null && (
          <div data-testid="vrPendingPanelError" className="mb-3">
            <ErrorNote message={panelError} />
          </div>
        )}
        {summary && <VrConfirmAllSummary result={summary.result} />}
        {error === undefined &&
          (rows.length === 0 ? (
            <EmptyNote>{t('vr.pendingEmpty')}</EmptyNote>
          ) : (
            <VrPendingRowTable
              rows={rows}
              busy={blocked}
              busyRow={typeof busy === 'number' ? busy : null}
              rowErrors={rowErrors}
              closed={closed}
              onEdit={setEditing}
              onDecide={(row, action) => void decide(row, action)}
            />
          ))}
        <VrRejectedList
          runId={runId}
          refreshKey={reads}
          closed={closed}
          busy={blocked}
          busyRow={typeof busy === 'number' ? busy : null}
          onRestore={(row) => void restore(row)}
        />
      </>
    );
  };

  return (
    <div data-testid="vrPendingPanel" data-run-id={runId}>
      {body()}
      {preview !== null && (
        <VrConfirmAllDialog preview={preview} busy={busy === 'all'} onConfirm={() => void confirmPreview()} onCancel={cancelPreview} />
      )}
      {editing && (
        <VrPendingDialog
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
