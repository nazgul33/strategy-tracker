// The press of "Confirm checked" (spec D19 to D21, D29): one request per run, in the order given. A run whose request fails keeps the words
// of its failure as its answer, and the next run is still pressed: a refusal of the run as a whole (a 4xx: nothing of it was written) in the
// adapter's words, any other failure with "Some of it may have been booked."
import { useRef, useState } from 'react';
import { ApiError } from '../../api';
import { errorText, type Translate } from '../../errortext';
import { useT } from '../../i18n';
import { mergeAnswers, type RunAnswer } from './pendingPress';
import type { PressBodyWire } from './pendingViewTypes';
import type { ReviewAdapter } from './reviewAdapter';

function failureText(err: unknown, t: Translate, adapter: ReviewAdapter): string {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
    const closedOn = typeof err.body.closedOn === 'string' ? { closedOn: err.body.closedOn } : {};
    return adapter.errorText(err.code, { key: '', error: err.code, ...closedOn });
  }
  return `${errorText(err, t)} ${t('pendingView.maybeBooked')}`;
}

export function useConfirmChecked(adapter: ReviewAdapter): {
  busy: boolean;
  /** Each run's answer since the confirm step was confirmed. */
  results: Map<number, RunAnswer>;
  /**
   * Presses the runs in the order given and resolves with this press's answers. `again`: a second press of the same confirm step (after an
   * IB ask), whose days replace the same days of the run's earlier answer in `results`.
   */
  press(bodies: readonly { runId: number; body: PressBodyWire }[], again?: boolean): Promise<Map<number, RunAnswer>>;
  /** Forgets the answers: the result goes. */
  clear(): void;
} {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Map<number, RunAnswer>>(new Map());
  // `busy` is the state of the render a handler was made in; this also stops a second press made before the next render.
  const pressing = useRef(false);

  const press = async (bodies: readonly { runId: number; body: PressBodyWire }[], again = false): Promise<Map<number, RunAnswer>> => {
    const answers = new Map<number, RunAnswer>();
    if (pressing.current) return answers;
    pressing.current = true;
    setBusy(true);
    try {
      for (const { runId, body } of bodies) {
        try {
          answers.set(runId, await adapter.press(runId, body));
        } catch (err) {
          answers.set(runId, { error: failureText(err, t, adapter) });
        }
      }
    } finally {
      pressing.current = false;
      setBusy(false);
    }
    setResults((before) => {
      if (!again) return answers;
      const merged = new Map(before);
      for (const [runId, answer] of answers) merged.set(runId, mergeAnswers(before.get(runId), answer));
      return merged;
    });
    return answers;
  };

  const clear = () => setResults(new Map());

  return { busy, results, press, clear };
}
