// The actions of the IB Pending tab's rows: one at a time (a confirm, a reject, Confirm all, or the re-read that follows an edit), the notes
// they leave, and the cycle-end warning of a confirm or of Confirm all. The panel (`IbPendingRows`) draws what this holds.
import { useRef, useState } from 'react';
import { ApiError } from '../../api';
import { ibApi } from '../../api.ib';
import type { IbConfirmAllResult, IbPendingDto } from '../../api.ib.pending.types';
import { errorText, isRefusal } from '../../errortext';
import { useT } from '../../i18n';
import { ibWriteErrorText } from './cycleEndText';
import type { IbResent } from './ibText';
import { useCycleEndAccept } from './useCycleEndAccept';

// One action at a time; 'list' is the re-read that follows an edit.
export type PendingBusy = number | 'all' | 'list' | null;

/** The summary of two presses of "Confirm all": what the newer says, with the rows booked by both and the newest press that resent deciding `delivered`. */
function addPress(older: IbConfirmAllResult, newer: IbConfirmAllResult): IbConfirmAllResult {
  return { ...newer, confirmed: newer.confirmed + older.confirmed, resent: newer.resent || older.resent, delivered: newer.resent ? newer.delivered : older.delivered };
}

export interface PendingSummary {
  result: IbConfirmAllResult;
  rows: IbPendingDto[];
}

/** `rows` is the list as the page shows it, `read` reads it again and `onChanged` lets the run page read the run again. */
export function useIbPendingActions(
  runId: number,
  rows: IbPendingDto[],
  read: () => Promise<void>,
  onChanged: () => void,
  /** An action starts: the page drops the notes it holds about an earlier one. */
  onAction?: () => void,
) {
  const t = useT();
  const [busy, setBusy] = useState<PendingBusy>(null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [summary, setSummary] = useState<PendingSummary | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  // What the last confirm said of the changed orders; null when it sent none.
  const [resent, setResent] = useState<IbResent | null>(null);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const acting = useRef(false);
  const { withAccept, dialog } = useCycleEndAccept();

  const clearNotes = () => {
    onAction?.();
    setSummary(null);
    setPanelError(null);
    setResent(null);
  };

  // Re-reads the list, then lets the run page re-read its books, counts and assumed days.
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

  // A confirm that would end the cycle asks first; Accept makes this same request again with the warning's token, and nothing else ever carries it.
  const decide = (row: IbPendingDto, action: 'confirm' | 'reject', keepImage?: boolean) =>
    exclusive(row.id, async () => {
      clearNotes();
      setRowErrors((prev) => ({ ...prev, [row.id]: '' }));
      try {
        if (action === 'confirm') {
          const done = await withAccept((acceptCycleEnd) => ibApi.confirmPending(runId, row, keepImage, acceptCycleEnd === undefined ? {} : { acceptCycleEnd }));
          // Cancelled at the warning: nothing was booked.
          if (done === null) return;
          setResent(done.resent ? { resent: true, delivered: done.delivered } : null);
        } else await ibApi.rejectPending(runId, row.id, keepImage);
        await refresh();
      } catch (err) {
        if (isRefusal(err)) {
          setRowErrors((prev) => ({ ...prev, [row.id]: ibWriteErrorText(err, t) }));
        } else {
          // The row may be gone (decided elsewhere) or the answer may have been lost: say it here, then look again.
          setPanelError(errorText(err, t, 'ibErr'));
          await refresh();
        }
      }
    });

  // An answer that says the press stopped at a day that would end the cycle opens the same warning as a refusal of a write does. On Accept the
  // press is made again with the stop's token and day (the days booked before the stop are counted in the summary of every press); on Cancel
  // the newest stopped answer is shown. After an accepted press a stop on that day or an earlier one asks again, headed by the changed line; a
  // stop on a later day is the second end, shown as its stop line with no dialog. A press that fails after a stop keeps the booked count of the
  // presses before it in the summary, beside the error.
  const confirmAll = () =>
    exclusive('all', async () => {
      const snapshot = rows;
      setRowErrors({});
      clearNotes();
      // What the presses that stopped booked, and the stop of the newest.
      const stopped: { carried: IbConfirmAllResult | null; at: NonNullable<IbConfirmAllResult['cycleEnds']> | null } = { carried: null, at: null };
      try {
        const answer = await withAccept(async (acceptCycleEnd) => {
          const result = await ibApi.confirmAllPending(
            runId,
            acceptCycleEnd === undefined || stopped.at === null ? {} : { acceptCycleEnd, acceptCycleEndOn: stopped.at.date },
          );
          const ends = result.cycleEnds;
          if (ends === null) return result;
          if (stopped.at !== null && ends.date > stopped.at.date) return result;
          stopped.carried = stopped.carried === null ? result : addPress(stopped.carried, result);
          stopped.at = ends;
          throw new ApiError(409, 'ib-cycle-ends', { ...ends });
        });
        const before = stopped.carried;
        const result = answer === null ? before : before === null ? answer : addPress(before, answer);
        if (result !== null) setSummary({ result, rows: snapshot });
        await refresh();
      } catch (err) {
        // The server books row by row, so some may have been booked before it failed.
        setPanelError(`${errorText(err, t, 'ibErr')} ${t('ib.confirmAll.maybeBooked')}`);
        if (stopped.carried !== null) setSummary({ result: stopped.carried, rows: snapshot });
        await refresh();
      }
    });

  // After an edit is saved, or after the dialog found its row already decided: stay busy until the list is back.
  const settle = (message?: string) =>
    exclusive('list', async () => {
      clearNotes();
      if (message !== undefined) setPanelError(message);
      await refresh();
    });

  return { busy, rowErrors, setRowErrors, summary, panelError, resent, acting, decide, confirmAll, settle, dialog };
}
