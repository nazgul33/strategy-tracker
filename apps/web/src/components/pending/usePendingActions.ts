// The actions of a Pending tab's rows: one at a time (a confirm, a reject, Confirm all, or the re-read that follows an edit) and the
// notes they leave. The strategy's own hook decides what a confirm, a reject and Confirm all send and say, through `exclusive`.
import { useRef, useState } from 'react';

// One action at a time; 'list' is the re-read that follows an edit.
export type PendingBusy = number | 'all' | 'list' | null;

/**
 * `read` reads the list again, `onChanged` lets the run page read the run again, `onAction` tells the page an action starts (it drops
 * the notes it holds about an earlier one) and `dropNotes` clears the notes only the strategy's hook holds.
 */
export function usePendingActions<S>(read: () => Promise<void>, onChanged: () => void, onAction?: () => void, dropNotes?: () => void) {
  const [busy, setBusy] = useState<PendingBusy>(null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [summary, setSummary] = useState<S | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const acting = useRef(false);

  const clearNotes = () => {
    onAction?.();
    setSummary(null);
    setPanelError(null);
    dropNotes?.();
  };

  // Re-reads the list, then lets the run page re-read its books.
  const refresh = async () => {
    await read();
    onChanged();
  };

  // Runs one action: the second call before the first has ended is dropped.
  const exclusive = async (who: PendingBusy, run: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(who);
    try {
      await run();
    } finally {
      acting.current = false;
      setBusy(null);
    }
  };

  // After an edit is saved, or after the dialog found its row already decided: stay busy until the list is back.
  const settle = (message?: string) =>
    exclusive('list', async () => {
      clearNotes();
      if (message !== undefined) setPanelError(message);
      await refresh();
    });

  return { busy, rowErrors, setRowErrors, summary, setSummary, panelError, setPanelError, acting, clearNotes, refresh, exclusive, settle };
}
