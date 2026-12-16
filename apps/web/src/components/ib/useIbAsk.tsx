// The questions an IB "Confirm checked" stops on (spec D-IB1 to D-IB3, D21, D30), asked as a typed write asks them: the cycle-end warning
// (`useCycleEndAccept`), the early-loss step (`IbEarlyLossStep`), and the move of later fills into the next cycle, which is accepted at once and
// confirmed with the cycle end that follows it, as `useFillWrite` does. The server reads only what a repeat carries for the asking day and one
// answer does not carry over to the next ask, so every answer of a press is kept by day and sent again with the next one.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../../api';
import type { IbAskWire, PressAcceptWire } from '../pending/pendingViewTypes';
import { IbEarlyLossStep } from './IbEarlyLossStep';
import { useCycleEndAccept } from './useCycleEndAccept';

type Answer = Omit<PressAcceptWire, 'day'>;

/**
 * A cycle-end ask as the refusal a typed write gets (409 `ib-cycle-ends`), which is what the warning opens on. `later` is the warning's list of
 * the fills that move with a rebook: the ask's `moves`, not its `later` (the press's later days).
 */
const cycleEndRefusal = (ask: Extract<IbAskWire, { kind: 'cycle-end' }>): ApiError =>
  new ApiError(409, 'ib-cycle-ends', { endsOn: ask.endsOn, seq: ask.seq, book: ask.book, token: ask.token, leaves: ask.leaves, later: ask.moves ?? [] });

export function useIbAsk(): {
  /** Asks the owner; resolves with everything accepted for the ask's day since `reset`, or null when he backs out (or the page goes away). */
  ask(ask: IbAskWire): Promise<PressAcceptWire | null>;
  /** A new press begins: what was accepted for the one before counts no more. */
  reset(): void;
  /** The cycle-end warning or the early-loss step, when one is open. */
  dialogs: ReactNode;
} {
  const { withAccept, dialog } = useCycleEndAccept();
  const accepted = useRef(new Map<string, PressAcceptWire>());
  const [lost, setLost] = useState<{ dates: string[] } | null>(null);
  const lostAnswer = useRef<((saveAnyway: boolean) => void) | null>(null);

  const answerLost = (saveAnyway: boolean) => {
    const resolve = lostAnswer.current;
    lostAnswer.current = null;
    setLost(null);
    resolve?.(saveAnyway);
  };
  // The page goes away with the step open: the press ends with nothing more sent.
  useEffect(() => () => lostAnswer.current?.(false), []);

  const answerOf = async (ask: IbAskWire): Promise<Answer | null> => {
    if (ask.kind === 'rebook-later') return { rebookLater: true };
    if (ask.kind === 'early-loss') {
      const saveAnyway = await new Promise<boolean>((resolve) => {
        lostAnswer.current = resolve;
        setLost({ dates: ask.dates });
      });
      return saveAnyway ? { acceptEarlyLoss: true } : null;
    }
    // A token accepted earlier in this press for the same day: the end changed since, and the warning says so.
    const before = accepted.current.get(ask.day)?.acceptCycleEnd;
    const token = await withAccept(async (accepting) => {
      if (accepting === undefined) throw cycleEndRefusal(ask);
      return accepting;
    }, before);
    return token === null ? null : { acceptCycleEnd: token };
  };

  const ask = async (asked: IbAskWire): Promise<PressAcceptWire | null> => {
    const answer = await answerOf(asked);
    if (answer === null) return null;
    const merged = { ...(accepted.current.get(asked.day) ?? { day: asked.day }), ...answer };
    accepted.current.set(asked.day, merged);
    return merged;
  };

  const dialogs = (
    <>
      {dialog}
      {lost !== null && <IbEarlyLossStep dates={lost.dates} deleting={false} busy={false} onAccept={() => answerLost(true)} onCancel={() => answerLost(false)} />}
    </>
  );

  return { ask, reset: () => accepted.current.clear(), dialogs };
}
