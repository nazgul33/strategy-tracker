// The actions of the IB waiting rows beside the view's own press: one at a time (a reject, or the re-read that follows an edit) and the note
// they leave. `IbPendingReview` draws what this holds; the one-at-a-time rule and the note are the shared `usePendingActions`.
import { ibApi } from '../../api.ib';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';
import { usePendingActions } from '../pending/usePendingActions';

/**
 * `read` reads the view again, `onChanged` lets the run page read the run again, `onAction` tells the panel an action starts (it drops the
 * notes it holds about an earlier one) and `dropNotes` clears the notes the view itself holds.
 */
export function useIbPendingActions(runId: number, read: () => Promise<void>, onChanged: () => void, onAction?: () => void, dropNotes?: () => void) {
  const t = useT();
  const { busy, panelError, setPanelError, acting, clearNotes, refresh, exclusive, settle } = usePendingActions<never>(read, onChanged, onAction, dropNotes);

  // `keepImage` is the owner's answer to the keep question (`useKeepAsk`). A failure means the row may be gone (decided elsewhere) or the
  // answer was lost: it is said in the panel, and the view shows what is stored now.
  const reject = (row: { id: number }, keepImage?: boolean) =>
    exclusive(row.id, async () => {
      clearNotes();
      try {
        await ibApi.rejectPending(runId, row.id, keepImage);
      } catch (err) {
        setPanelError(errorText(err, t, 'ibErr'));
      }
      await refresh();
    });

  return { busy, acting, panelError, clearNotes, reject, settle };
}
