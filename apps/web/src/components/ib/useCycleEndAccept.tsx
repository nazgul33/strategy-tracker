// Wraps one IB write that can end a cycle. The write is made without the owner's acceptance first; when the server answers 409
// `ib-cycle-ends` the warning opens with the days it books, and Accept makes the same write again with `acceptCycleEnd: true`.
import { useRef, useState, type ReactNode } from 'react';

import { ApiError } from '../../api';
import type { IbCycleEndDto } from '../../api.ib.types';
import { cycleEndOf } from './cycleEndText';
import { IbCycleEndDialog } from './IbCycleEndDialog';

interface Asked {
  end: IbCycleEndDto;
  busy: boolean;
}

export function useCycleEndAccept(): {
  /**
   * Runs `call(false)`. On a 409 `ib-cycle-ends` the warning opens; on Accept it resolves `call(true)` (the warning stays, busy, while that runs), on
   * Cancel it resolves null with nothing written. Any other error rejects, and so does an error of the accepted call.
   */
  withAccept<T>(call: (acceptCycleEnd: boolean) => Promise<T>): Promise<T | null>;
  dialog: ReactNode;
} {
  const [asked, setAsked] = useState<Asked | null>(null);
  const answer = useRef<((accepted: boolean) => void) | null>(null);

  const decide = (accepted: boolean) => {
    const resolve = answer.current;
    if (resolve === null) return;
    answer.current = null;
    setAsked((prev) => (prev !== null && accepted ? { ...prev, busy: true } : null));
    resolve(accepted);
  };

  const withAccept = async <T,>(call: (acceptCycleEnd: boolean) => Promise<T>): Promise<T | null> => {
    try {
      return await call(false);
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409 && err.code === 'ib-cycle-ends')) throw err;
      const accepted = await new Promise<boolean>((resolve) => {
        answer.current = resolve;
        setAsked({ end: cycleEndOf(err.body), busy: false });
      });
      if (!accepted) return null;
      try {
        return await call(true);
      } finally {
        setAsked(null);
      }
    }
  };

  const dialog =
    asked === null ? null : <IbCycleEndDialog end={asked.end} busy={asked.busy} onAccept={() => decide(true)} onCancel={() => decide(false)} />;
  return { withAccept, dialog };
}
