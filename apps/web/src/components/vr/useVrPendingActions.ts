// The actions of the VR Pending tab's rows: one at a time (a confirm, a reject, Confirm all, or the re-read that follows an edit) and the
// notes they leave. The panel (`VrPendingPanel`) draws what this holds; the one-at-a-time rule and the notes are the shared `usePendingActions`.
import { useState } from 'react';
import { ApiError } from '../../api';
import { vrApi } from '../../api.vr';
import type { VrConfirmAllPreview, VrConfirmAllResult, VrPendingDto, VrRejectedDto, VrSetAsideDto } from '../../api.vr.types';
import { errorText, isRefusal } from '../../errortext';
import { useT } from '../../i18n';
import { usePendingActions } from '../pending/usePendingActions';

export interface VrPendingSummary {
  result: VrConfirmAllResult;
}

/** `read` reads the list again and `onChanged` lets the run page read the run again. */
export function useVrPendingActions(runId: number, read: () => Promise<void>, onChanged: () => void) {
  const t = useT();
  const { busy, rowErrors, setRowErrors, summary, setSummary, panelError, setPanelError, acting, clearNotes, refresh, exclusive, settle } =
    usePendingActions<VrPendingSummary>(read, onChanged);
  const [preview, setPreview] = useState<VrConfirmAllPreview | null>(null);

  // `keepImage` is the owner's answer to the keep question (`useKeepAsk`); Confirm all never asks.
  const decide = (row: VrPendingDto, action: 'confirm' | 'reject', keepImage?: boolean) =>
    exclusive(row.id, async () => {
      clearNotes();
      setRowErrors((prev) => ({ ...prev, [row.id]: '' }));
      try {
        // The mark the owner saw goes with the press: the server refuses it when the mark changed since.
        if (action === 'confirm') await vrApi.confirmPending(runId, row.id, { marked: row.dupPrice !== null }, keepImage);
        else await vrApi.rejectPending(runId, row.id, keepImage);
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

  // Back to waiting: the row is read again with the waiting list. Any failure is worded in the panel (the row may have been brought back
  // elsewhere, or the run closed), then the list is read again.
  const restore = (row: VrRejectedDto) =>
    exclusive(row.id, async () => {
      clearNotes();
      try {
        await vrApi.restorePending(runId, row.id);
      } catch (err) {
        setPanelError(errorText(err, t, 'vrErr'));
      }
      await refresh();
    });

  // A set-aside fill becomes a waiting row: both lists are read again. Any failure is worded in the panel (the fill may have been brought back
  // elsewhere, its cycle may have ended, or the run closed), then the lists are read again.
  // The read has its own ids, so its busy key is its negative: it never marks a waiting or rejected row of the same number.
  const bringBack = (row: VrSetAsideDto) =>
    exclusive(-row.readId, async () => {
      clearNotes();
      try {
        await vrApi.bringBackSetAside(runId, row.readId);
      } catch (err) {
        setPanelError(errorText(err, t, 'vrErr'));
      }
      await refresh();
    });

  // Confirm all is two steps: the press reads what it would do and shows it; only the dialog's Confirm sends, with the ids it showed.
  const openPreview = () =>
    exclusive('all', async () => {
      setRowErrors({});
      try {
        setPreview(await vrApi.previewConfirmAll(runId));
      } catch (err) {
        // Nothing was written: say why, then look again (the run may have closed or the list moved on). The summary of the press
        // before it is dropped, so its "Booked" line does not sit beside this error.
        setSummary(null);
        setPanelError(errorText(err, t, 'vrErr'));
        await refresh();
      }
    });

  const cancelPreview = () => {
    if (!acting.current) setPreview(null);
  };

  const confirmPreview = () =>
    exclusive('all', async () => {
      if (preview === null) return;
      clearNotes();
      try {
        const result = await vrApi.confirmAllPending(runId, {
          rowIds: preview.book.map((r) => r.id),
          replaceFillIds: preview.replace.map((f) => f.id),
        });
        setPreview(null);
        setSummary({ result });
        await refresh();
      } catch (err) {
        setPreview(null);
        // An answer means the server refused the whole press and wrote nothing; a lost answer may hide a booked press.
        const answered = err instanceof ApiError && err.status < 500;
        setPanelError(answered ? errorText(err, t, 'vrErr') : `${errorText(err, t, 'vrErr')} ${t('vr.confirmAllMaybeBooked')}`);
        await refresh();
      }
    });

  return { busy, acting, rowErrors, setRowErrors, summary, panelError, preview, decide, restore, bringBack, openPreview, cancelPreview, confirmPreview, settle };
}
