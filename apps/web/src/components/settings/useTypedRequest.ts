import { useEffect, useRef, useState } from 'react';
import { errorText } from '../../errortext';
import { useT } from '../../i18n';

/**
 * One question to the vision server about the values on the page. `basis` is what the answer depends on: a change of it clears the
 * answer and frees the button, and the end of a request a change or a newer one replaced is ignored.
 */
export function useTypedRequest<T>(basis: unknown[], ask: () => Promise<T>) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<T | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const seq = useRef(0);

  function reset() {
    seq.current += 1;
    setBusy(false);
    setResult(null);
    setFailure(null);
  }

  const key = JSON.stringify(basis);
  useEffect(reset, [key]);

  async function run() {
    reset();
    const mine = seq.current;
    setBusy(true);
    try {
      const answer = await ask();
      if (seq.current === mine) setResult(answer);
    } catch (err) {
      if (seq.current === mine) setFailure(errorText(err, t, 'settingsErr'));
    } finally {
      if (seq.current === mine) setBusy(false);
    }
  }

  return { busy, result, failure, run, reset };
}
