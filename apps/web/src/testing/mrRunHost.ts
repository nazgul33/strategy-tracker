import { createElement } from 'react';

import { useHashRoute } from '../components/hooks';
import type { MrRunPage } from '../pages/MrRun';

/**
 * The MR run page as `App` mounts it, for a suite that clicks its tabs: the shown tab and the highlighted notice come from the
 * address. The page is passed in because it loads after GlobalRegistrator.register(). A tab click writes the address, so the
 * suite clears `window.location.hash` after each test.
 */
export function MrRunHost({ page, id }: { page: typeof MrRunPage; id: number }) {
  const route = useHashRoute();
  const linked = route.page === 'mrRun' ? route : undefined;
  return createElement(page, { id, tab: linked?.tab, highlightNoticeId: linked?.notice });
}
