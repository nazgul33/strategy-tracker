// Wraps one IB write that can end a cycle. The write is made without the owner's acceptance first; when the server answers 409
// `ib-cycle-ends` the warning opens with the days it books, and Accept makes the same write again with the warning's token. A write
// that meets another 409 after Accept (the run changed since the warning) opens the warning again, headed by the changed line.
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { ApiError } from '../../api';
import type { IbCycleEndDto } from '../../api.ib.types';
import { cycleEndOf } from './cycleEndText';
import { IbCycleEndDialog } from './IbCycleEndDialog';

interface Asked {
  end: IbCycleEndDto;
  busy: boolean;
  changed: boolean;
}

export function useCycleEndAccept(): {
  /**
   * Runs `call(undefined)`. On a 409 `ib-cycle-ends` the warning opens; on Accept it resolves `call(token)` with the token of that 409 (the warning
   * stays, busy, while that runs), and a 409 of that call opens the warning again with `changed`. On Cancel, or when the page goes away with the
   * warning open, it resolves null with nothing more written. Any other error rejects, and so does an error of the accepted call. `sentFirst` is a
   * token the first call sends of its own (an acceptance remembered for the same request): a 409 to it opens the warning with `changed` too.
   */
  withAccept<T>(call: (acceptCycleEnd: string | undefined) => Promise<T>, sentFirst?: string): Promise<T | null>;
  dialog: ReactNode;
} {
  const [asked, setAsked] = useState<Asked | null>(null);
  const answer = useRef<((accepted: boolean) => void) | null>(null);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      const resolve = answer.current;
      answer.current = null;
      resolve?.(false);
    };
  }, []);

  const decide = (accepted: boolean) => {
    const resolve = answer.current;
    if (resolve === null) return;
    answer.current = null;
    setAsked((prev) => (prev !== null && accepted ? { ...prev, busy: true } : null));
    resolve(accepted);
  };

  const withAccept = async <T,>(call: (acceptCycleEnd: string | undefined) => Promise<T>, sentFirst?: string): Promise<T | null> => {
    let token: string | undefined;
    let sent = sentFirst;
    try {
      for (;;) {
        try {
          return await call(token);
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 409 && err.code === 'ib-cycle-ends')) throw err;
          if (gone.current) return null;
          const end = cycleEndOf(err.body);
          const changed = token !== undefined || sent !== undefined;
          sent = undefined;
          const accepted = await new Promise<boolean>((resolve) => {
            answer.current = resolve;
            setAsked({ end, busy: false, changed });
          });
          if (!accepted) return null;
          token = end.token;
        }
      }
    } finally {
      setAsked(null);
    }
  };

  const dialog =
    asked === null ? null : (
      <IbCycleEndDialog end={asked.end} busy={asked.busy} changed={asked.changed} onAccept={() => decide(true)} onCancel={() => decide(false)} />
    );
  return { withAccept, dialog };
}
