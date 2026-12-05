import { useRef, useState } from 'react';
import { ApiError } from '../api';
import { splitCalendarApi, type SplitDecisionAction } from '../api.splitcalendar';
import { errorText } from '../errortext';
import { useT } from '../i18n';

/**
 * Sends one calendar decision at a time. Whatever the answer is, other than a failure that decided nothing, `onChanged` says that
 * the lists are to be read again: after a 409 (`not-open`: it was decided meanwhile) too, which also sets `decided` so that the
 * owner is told why the item is gone. `busy` lasts until `onChanged` has resolved (a reading of the page that returns its promise), so that
 * no second decision starts meanwhile. `decided` and `error` are cleared by the next decision.
 */
export function useSplitDecision(onChanged: () => void | Promise<void>) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [decided, setDecided] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);

  const decide = async (id: number, action: SplitDecisionAction) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setDecided(false);
    setError(null);
    try {
      await splitCalendarApi.decide(id, action);
      await onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDecided(true);
        await onChanged();
      } else {
        setError(errorText(err, t));
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { busy, decided, error, decide };
}
