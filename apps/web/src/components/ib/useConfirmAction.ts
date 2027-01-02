// The confirm step the IB banners and panels share: which question is open, a busy flag that lasts until the page has read the run again,
// and the worded error of a refused send.
import { useRef, useState } from 'react';

export interface ConfirmAction<K> {
  open: K | null;
  /** Opens a question (or closes with `null`) and clears the last error. */
  ask: (question: K | null) => void;
  busy: boolean;
  error: string | null;
  /** Closes the question and reads the run again; busy until that has resolved. A dialog that wrote on its own calls this. */
  done: () => Promise<void>;
  /**
   * Sends, then runs `done`. A `send` that answers `false` wrote nothing (the owner declined the cycle-end warning): no reload, the question stays.
   * A throw is worded by `errorText` and reads the run again too: after a refusal or a lost answer it may not be what is shown. A call while
   * another runs does nothing.
   */
  run: (send: () => Promise<boolean | void>) => Promise<void>;
}

export function useConfirmAction<K>(onChanged: () => Promise<void>, errorText: (err: unknown) => string): ConfirmAction<K> {
  const [open, setOpen] = useState<K | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // `busy` is the state of the render a handler was made in; this also stops a second call made before the next render.
  const running = useRef(false);

  const ask = (question: K | null) => {
    setError(null);
    setOpen(question);
  };

  const done = async () => {
    setOpen(null);
    setBusy(true);
    try {
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  const run = async (send: () => Promise<boolean | void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      if ((await send()) !== false) await done();
    } catch (err) {
      setError(errorText(err));
      await onChanged();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { open, ask, busy, error, done, run };
}
