// The actions of the VR Pending tab's rows: one at a time (a confirm, a reject, Confirm all, or the re-read that follows an edit) and the
// notes they leave. The panel (`VrPendingPanel`) draws what this holds; the one-at-a-time rule and the notes are the shared `usePendingActions`.
import { vrApi } from '../../api.vr';
import type { VrConfirmAllResult, VrPendingDto } from '../../api.vr.types';
import { errorText, isRefusal } from '../../errortext';
import { useT } from '../../i18n';
import { usePendingActions } from '../pending/usePendingActions';

export interface VrPendingSummary {
  result: VrConfirmAllResult;
  rows: VrPendingDto[];
}

/** `rows` is the list as the page shows it, `read` reads it again and `onChanged` lets the run page read the run again. */
export function useVrPendingActions(runId: number, rows: VrPendingDto[], read: () => Promise<void>, onChanged: () => void) {
  const t = useT();
  const { busy, rowErrors, setRowErrors, summary, setSummary, panelError, setPanelError, clearNotes, refresh, exclusive, settle } =
    usePendingActions<VrPendingSummary>(read, onChanged);

  const decide = (row: VrPendingDto, action: 'confirm' | 'reject') =>
    exclusive(row.id, async () => {
      clearNotes();
      setRowErrors((prev) => ({ ...prev, [row.id]: '' }));
      try {
        if (action === 'confirm') await vrApi.confirmPending(runId, row.id);
        else await vrApi.rejectPending(runId, row.id);
        await refresh();
      } catch (err) {
        if (isRefusal(err)) {
          setRowErrors((prev) => ({ ...prev, [row.id]: errorText(err, t, 'vrErr') }));
        } else {
          // The row may be gone (decided elsewhere) or the answer may have been lost: say it here, then look again.
          setPanelError(errorText(err, t, 'vrErr'));
          await refresh();
        }
      }
    });

  const confirmAll = () =>
    exclusive('all', async () => {
      const snapshot = rows;
      setRowErrors({});
      clearNotes();
      try {
        // The list the owner sees is the one the press books: the preview's ids go back as `seen`.
        const preview = await vrApi.previewConfirmAll(runId);
        const result = await vrApi.confirmAllPending(runId, {
          rowIds: preview.book.map((r) => r.id),
          replaceFillIds: preview.replace.map((f) => f.id),
        });
        setSummary({ result, rows: snapshot });
        await refresh();
      } catch (err) {
        // The press is all or nothing, but a lost answer may hide a booked one: say it here, then look again.
        setPanelError(`${errorText(err, t, 'vrErr')} ${t('vr.confirmAllMaybeBooked')}`);
        await refresh();
      }
    });

  return { busy, rowErrors, setRowErrors, summary, panelError, decide, confirmAll, settle };
}
