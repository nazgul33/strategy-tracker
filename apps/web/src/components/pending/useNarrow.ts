// True under 960 px, where the pending review stacks each line into a card (spec D33). The three columns of the wide layout need 880 px, and
// the page (its own margins and the card around the view) has them from a 960 px window on: under that the right column, with its delete
// boxes, would be off the screen. It follows the window as it is resized or turned.
import { useEffect, useState } from 'react';

const QUERY = '(max-width: 959px)';

/**
 * The same width in class names, for what a narrow screen changes without a re-draw: a link or small button is larger under it, where a
 * finger has to hit it. The toolbar and the footer spell the width out in their own classes (`min-[960px]:`).
 */
export const NARROW_LINK = 'max-[959px]:px-2.5 max-[959px]:py-1.5';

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
