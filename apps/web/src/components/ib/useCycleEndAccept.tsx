// Wraps one IB write that can end a cycle. The write is made without the owner's acceptance first; when the server answers 409
// `ib-cycle-ends` the warning opens with the days it books, and Accept makes the same write again with the warning's token. A write
// that meets another 409 after Accept (the run changed since the warning) opens the warning again, headed by the changed line.
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { ApiError } from '../../api';
import type { IbCycleEndDto } from '../../api.ib.types';
import { cycleEndOf } from './cycleEndText';
import type { IbAlsoOffer, IbAlsoPick } from './ibAlsoFills';
import { IbCycleEndDialog } from './IbCycleEndDialog';

interface Asked {
  end: IbCycleEndDto;
  busy: boolean;
  changed: boolean;
  fills?: IbAlsoOffer;
}

/** What the owner decided at the warning: Accept (with the day's other fills typed there, when the warning offered them) or Cancel. */
interface Decision {
  accepted: boolean;
  also?: IbAlsoPick;
}

export function useCycleEndAccept(): {
  /**
   * Runs `call(undefined)`. On a 409 `ib-cycle-ends` the warning opens; on Accept it resolves `call(token)` with the token of that 409 (the warning
   * stays, busy, while that runs), and a 409 of that call opens the warning again with `changed`. On Cancel, or when the page goes away with the
   * warning open, it resolves null with nothing more written. Any other error rejects, and so does an error of the accepted call. `sentFirst` is a
   * token the first call sends of its own (an acceptance remembered for the same request): a 409 to it opens the warning with `changed` too.
   * `offer`: the warning lets the owner type the day's other fills (a typed fill's add); the call then takes them as its second argument after Accept.
   */
  withAccept<T>(call: (acceptCycleEnd: string | undefined, also?: IbAlsoPick) => Promise<T>, sentFirst?: string, offer?: IbAlsoOffer): Promise<T | null>;
  dialog: ReactNode;
} {
  const [asked, setAsked] = useState<Asked | null>(null);
  const answer = useRef<((decision: Decision) => void) | null>(null);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      const resolve = answer.current;
      answer.current = null;
      resolve?.({ accepted: false });
    };
  }, []);

  const decide = (accepted: boolean, also?: IbAlsoPick) => {
    const resolve = answer.current;
    if (resolve === null) return;
    answer.current = null;
    setAsked((prev) => (prev !== null && accepted ? { ...prev, busy: true } : null));
    resolve({ accepted, also });
  };

  const withAccept = async <T,>(call: (acceptCycleEnd: string | undefined, also?: IbAlsoPick) => Promise<T>, sentFirst?: string, offer?: IbAlsoOffer): Promise<T | null> => {
    let token: string | undefined;
    let also: IbAlsoPick | undefined;
    let sent = sentFirst;
    try {
      for (;;) {
        try {
          return await call(token, also);
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 409 && err.code === 'ib-cycle-ends')) throw err;
          if (gone.current) return null;
          const end = cycleEndOf(err.body);
          const changed = token !== undefined || sent !== undefined;
          sent = undefined;
          const decision = await new Promise<Decision>((resolve) => {
            answer.current = resolve;
            setAsked({ end, busy: false, changed, fills: offer });
          });
          if (!decision.accepted) return null;
          token = end.token;
          also = decision.also;
        }
      }
    } finally {
      setAsked(null);
    }
  };

  const dialog =
    asked === null ? null : (
      <IbCycleEndDialog
        end={asked.end}
        busy={asked.busy}
        changed={asked.changed}
        fills={asked.fills}
        onAccept={(pick) => decide(true, pick)}
        onCancel={() => decide(false)}
      />
    );
  return { withAccept, dialog };
}
