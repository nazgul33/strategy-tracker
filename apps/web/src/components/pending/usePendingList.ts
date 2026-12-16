// What a Pending tab reads (a list, or a view answer): read once, then read again on a changed `refreshKey` or when an action asks for it.
// `reading` is true during every read after the first, whatever started it: the rows on screen are stale until it lands, so no action may start.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAsync } from '../hooks';

export function usePendingList<T>(load: () => Promise<T>, deps: readonly unknown[], refreshKey?: number) {
  const { data, error, failure, loading, reload } = useAsync(load, deps);
  const [reading, setReading] = useState(false);
  // Counts the reads after the first that have ended, whether they succeeded or failed.
  const [reads, setReads] = useState(0);
  const read = useCallback(async () => {
    setReading(true);
    try {
      await reload();
    } finally {
      setReading(false);
      setReads((n) => n + 1);
    }
  }, [reload]);
  const seenKey = useRef(refreshKey);
  useEffect(() => {
    if (seenKey.current === refreshKey) return;
    seenKey.current = refreshKey;
    void read();
  }, [refreshKey, read]);
  return { data, error, failure, loading, reading, reads, read };
}
