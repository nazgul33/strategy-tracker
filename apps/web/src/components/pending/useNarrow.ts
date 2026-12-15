// True under 768 px, where the pending review stacks each line into a card (spec D33). It follows the window as it is resized or turned.
import { useEffect, useState } from 'react';

const QUERY = '(max-width: 767px)';

const media = (): MediaQueryList | null => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => media()?.matches ?? false);
  useEffect(() => {
    const mq = media();
    if (mq === null) return;
    const read = () => setNarrow(mq.matches);
    read();
    mq.addEventListener('change', read);
    return () => mq.removeEventListener('change', read);
  }, []);
  return narrow;
}
