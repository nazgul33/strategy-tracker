import { useEffect, useRef } from 'react';

/** Calls `reload` when `key` changes after the first render: a write made outside a panel is read into it in place. */
export function useRereadOnKey(key: number | undefined, reload: () => Promise<void>): void {
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    void reload();
  }, [key, reload]);
}
