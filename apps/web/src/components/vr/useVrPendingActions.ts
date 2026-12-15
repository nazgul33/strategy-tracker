// The actions of the VR pending rows beside the view's own press: one at a time (a reject, a restore, a bring back, or the re-read that
// follows an edit) and the note they leave. `VrPendingReview` draws what this holds; the one-at-a-time rule and the note are the shared
// `usePendingActions`. Every action names its run, so the same hook serves a run's tab and the page of every run.
import { vrApi } from '../../api.vr';
import type { VrRejectedDto, VrSetAsideDto } from '../../api.vr.types';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { usePendingActions } from '../pending/usePendingActions';

/** `read` reads the view again and `onChanged` lets the run page read the run again. */
export function useVrPendingActions(read: () => Promise<void>, onChanged: () => void) {
  const t = useT();
  const { busy, panelError, setPanelError, acting, clearNotes, refresh, exclusive, settle } = usePendingActions<never>(read, onChanged);

  /** Runs one request, words any failure in the panel, then reads the view again whatever it answered. */
  const act = (who: number, request: () => Promise<unknown>) =>
    exclusive(who, async () => {
      clearNotes();
      try {
        await request();
      } catch (err) {
        setPanelError(errorText(err, t, 'vrErr'));
      }
      await refresh();
    });

  // `keepImage` is the owner's answer to the keep question (`useKeepAsk`). A failure means the row may be gone (decided elsewhere) or the
  // answer was lost: it is said in the panel, and the view shows what is stored now.
  const reject = (row: { runId: number; id: number }, keepImage?: boolean) => act(row.id, () => vrApi.rejectPending(row.runId, row.id, keepImage));

  // Back to waiting: the row is read again with the view. A failure: the row may have been brought back elsewhere, or the run closed.
  const restore = (runId: number, row: VrRejectedDto) => act(row.id, () => vrApi.restorePending(runId, row.id));

  // A set-aside fill becomes a waiting row. A failure: the fill may have been brought back elsewhere, its cycle may have ended, or the run
  // closed. The read has its own ids, so its busy key is its negative: it never marks a waiting or rejected row of the same number.
  const bringBack = (runId: number, row: VrSetAsideDto) => act(-row.readId, () => vrApi.bringBackSetAside(runId, row.readId));

  return { busy, acting, panelError, clearNotes, reject, restore, bringBack, settle };
}
