// The read of a pending review (spec D29): once, then again on a changed `refreshKey` and whenever the view asks (after a press, an edit, a
// reject). The answer on screen stays while a later read runs or fails; `error` is the value the last read threw, for the page to word;
// `reads` counts the reads after the first that have ended, for the lists a page reads again with its view.
import { usePendingList } from './usePendingList';

export function usePendingView<T>(
  load: () => Promise<T>,
  deps: readonly unknown[],
  refreshKey?: number,
): { data: T | undefined; error: unknown; loading: boolean; reading: boolean; reads: number; read: () => Promise<void> } {
  const { data, failure, loading, reading, reads, read } = usePendingList(load, deps, refreshKey);
  return { data, error: failure, loading, reading, reads, read };
}
