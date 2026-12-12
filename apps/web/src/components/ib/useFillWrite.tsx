// The writes of the IB fill dialog (add, edit, delete): their busy state and error, the owner's acceptances and the two questions a write may ask.
// An acceptance belongs to one exact request: its method, the fill and the body. A write that ends a cycle asks first (409 `ib-cycle-ends`) and is
// repeated with `acceptCycleEnd`, the warning's token, on Accept; a write that makes an early take-profit stop counting (409 `ib-early-sale-lost`) shows its step and
// "Save anyway" repeats the same request with `acceptEarlyLoss`, and with `acceptCycleEnd` when that request was accepted before. Any other request
// asks again, and any failure of an accepted request other than the early-loss refusal takes the acceptance back. Cancel at the early-loss step
// leaves the cycle-end acceptance alone: it belongs to that exact request, so pressing Save again for the same request does not ask about the end
// twice; any other request asks again. A write refused 422 `ib-fill-after-cycle-end` with `movable` true is sent again at once with `rebookLater`
// and no token: the cycle-end warning that answers it names the later fills that move (one confirm step), and a following early-loss retry carries
// both flags.
import { useRef, useState, type ReactNode } from 'react';

import { ApiError } from '../../api';
import type { IbAccept } from '../../api.ib.types';
import { useT } from '../../i18n';
import { ibWriteErrorText } from './cycleEndText';
import { IbEarlyLossStep } from './IbEarlyLossStep';
import { useCycleEndAccept } from './useCycleEndAccept';

interface Lost {
  dates: string[];
  deleting: boolean;
  retry: () => void;
}

/** What a retry carries on top of the cycle-end token: the early-loss acceptance and the rebook of the later fills. */
interface Flags {
  acceptEarlyLoss: boolean;
  rebookLater: boolean;
}

const isEarlyLoss = (err: unknown): err is ApiError => err instanceof ApiError && err.code === 'ib-early-sale-lost';

const isFillAfterEnd = (err: unknown): err is ApiError => err instanceof ApiError && err.code === 'ib-fill-after-cycle-end';

/** The refusal says the later fills can be moved into the next cycle (`movable`), and names them. */
const canMove = (err: ApiError): boolean => err.body.movable === true && Array.isArray(err.body.later) && err.body.later.length > 0;

const datesOf = (body: Record<string, unknown>): string[] =>
  Array.isArray(body.dates) ? body.dates.filter((d): d is string => typeof d === 'string') : [];

export function useFillWrite(onDone: () => void): {
  /** Makes the write `key` names; a request already running is left alone. Nothing happens on the page for a cancelled question. */
  send(key: string, request: (accept: IbAccept) => Promise<unknown>, deleting?: boolean): void;
  busy: boolean;
  error: string | null;
  /** Shows a message of the dialog's own checks in the error place. */
  fail(message: string): void;
  /** Takes the error and an open early-loss question away. */
  clear(): void;
  /** The cycle-end warning and the early-loss step, when one is open. */
  dialogs: ReactNode;
} {
  const t = useT();
  const { withAccept, dialog } = useCycleEndAccept();
  const accepted = useRef<{ key: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLost] = useState<Lost | null>(null);

  const write = (key: string, request: (accept: IbAccept) => Promise<unknown>) =>
    withAccept(async (accepting) => {
      if (accepting !== undefined) accepted.current = { key, token: accepting };
      else if (accepted.current?.key !== key) accepted.current = null;
      const sent = accepted.current?.key === key ? accepted.current.token : undefined;
      try {
        return await request(sent === undefined ? {} : { acceptCycleEnd: sent });
      } catch (err) {
        if (sent !== undefined && !isEarlyLoss(err)) accepted.current = null;
        throw err;
      }
    }, accepted.current?.key === key ? accepted.current.token : undefined);

  const attempt = async (key: string, request: (accept: IbAccept) => Promise<unknown>, deleting: boolean, flags: Flags) => {
    setBusy(true);
    setError(null);
    // The steps make room for what the re-send may answer (a changed cycle end shows its warning on top, alone).
    if (flags.acceptEarlyLoss) setLost(null);
    try {
      const done = await write(key, (accept) =>
        request({ ...accept, ...(flags.acceptEarlyLoss ? { acceptEarlyLoss: true } : {}), ...(flags.rebookLater ? { rebookLater: true } : {}) }),
      );
      if (done !== null) onDone();
    } catch (err) {
      if (!flags.acceptEarlyLoss && isEarlyLoss(err)) {
        setLost({ dates: datesOf(err.body), deleting, retry: () => void attempt(key, request, deleting, { ...flags, acceptEarlyLoss: true }) });
      } else if (!flags.rebookLater && isFillAfterEnd(err) && canMove(err)) {
        // The repeat asks the cycle end, which names the fills that move: the owner confirms once.
        await attempt(key, request, deleting, { ...flags, rebookLater: true });
        return;
      } else setError(ibWriteErrorText(err, t));
    } finally {
      setBusy(false);
    }
  };

  const send = (key: string, request: (accept: IbAccept) => Promise<unknown>, deleting = false) => {
    if (busy) return;
    setLost(null);
    void attempt(key, request, deleting, { acceptEarlyLoss: false, rebookLater: false });
  };

  const dialogs = (
    <>
      {dialog}
      {lost !== null && (
        <IbEarlyLossStep dates={lost.dates} deleting={lost.deleting} busy={busy} onAccept={lost.retry} onCancel={() => setLost(null)} />
      )}
    </>
  );

  const clear = () => {
    setError(null);
    setLost(null);
  };

  return { send, busy, error, fail: setError, clear, dialogs };
}
