import { useEffect, useRef } from 'react';

import { useRefreshOnFocus } from '../hooks';

/**
 * Reads a tab's list again in place: when `key` changes after the first render (a write made outside the panel), and when the window
 * is looked at again (the morning job and Telegram change orders and fills while the page is open).
 */
export function useListReread(key: number | undefined, reload: () => Promise<void>): void {
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    void reload();
  }, [key, reload]);
  useRefreshOnFocus(() => void reload());
}
