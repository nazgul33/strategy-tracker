// The test kit of the pending review's pieces: a stub adapter and a host that keeps the ticks and the bucket picks beside each other, as the view
// does. React and the components load inside the function because they have to load after GlobalRegistrator.register().
import type { ReactElement } from 'react';
import { pressAlertOkOver } from './dom';
import {
  clearTicks, matchScreenshots, openingTicks, pressToggle, setBox,
  type BucketPick, type Category, type Scope, type TickId,
} from '../components/pending/pendingTicks';
import type { RefusedKeyWire, ViewGroupWire } from '../components/pending/pendingViewTypes';
import type { ReviewAdapter } from '../components/pending/reviewAdapter';

export interface HostProps {
  groups: readonly ViewGroupWire[];
  adapter: ReviewAdapter;
  /** Absent: `useNarrow()` decides, as in the view. */
  narrow?: boolean;
  /** Absent: the view's opening ticks (New and Updates). */
  start?: ReadonlySet<TickId>;
  refused?: ReadonlyMap<string, RefusedKeyWire>;
  busy?: boolean;
}

/** One `matchMedia` stub for a test: `set` flips the answer and tells the listeners. Returns the undo. */
export function stubMatchMedia(matches: boolean): { set: (next: boolean) => void; restore: () => void; queries: string[] } {
  const before = window.matchMedia;
  const listeners = new Set<() => void>();
  const queries: string[] = [];
  let now = matches;
  window.matchMedia = ((query: string) => {
    queries.push(query);
    return {
      get matches() { return now; },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
  }) as unknown as typeof window.matchMedia;
  return {
    set: (next) => { now = next; for (const fn of [...listeners]) fn(); },
    restore: () => { window.matchMedia = before; },
    queries,
  };
}

export async function pendingReviewKit() {
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { PendingReviewGroup } = await import('../components/pending/PendingReviewGroup');
  const { PendingReviewToolbar } = await import('../components/pending/PendingReviewToolbar');
  const { useNarrow } = await import('../components/pending/useNarrow');
  const d = React.createElement;

  const stubAdapter = (over: Partial<ReviewAdapter> = {}): ReviewAdapter => ({
    strategy: 'vr',
    testIdPrefix: 'xReview',
    rowLinks: () => null,
    errorText: (code) => `refused: ${code}`,
    press: async () => ({ days: [], ask: null }),
    ...over,
  });

  function Host({ groups, adapter, narrow, start, refused, busy }: HostProps) {
    const byQuery = useNarrow();
    const [on, setOn] = React.useState<ReadonlySet<TickId>>(() => start ?? openingTicks(groups));
    const [picks, setPicks] = React.useState<ReadonlyMap<TickId, BucketPick>>(new Map());
    const [said, setSaid] = React.useState<string | null>(null);
    const act = (action: Category | 'match' | 'clear', scope?: Scope) => {
      setOn((prev) => (action === 'match' ? matchScreenshots(groups, prev, scope) : action === 'clear' ? clearTicks(groups, prev, scope) : pressToggle(groups, prev, action, scope)));
      setSaid(`pressed ${action}${scope === undefined ? '' : ` in ${scope.groupKey}`}`);
    };
    return d(
      'div',
      null,
      d(PendingReviewToolbar, { groups, on, onAction: (a) => act(a), said, busy }),
      groups.map((group) =>
        d(PendingReviewGroup, {
          key: `${group.runId}-${group.key}`,
          group,
          siblings: groups,
          on,
          onBox: (id, value) => setOn((prev) => setBox(groups, prev, id, value)),
          picks,
          onPick: (id, pick) =>
            setPicks((prev) => {
              const next = new Map(prev);
              if (pick === null) next.delete(id);
              else next.set(id, pick);
              return next;
            }),
          onGroupAction: (a) => act(a, { runId: group.runId, groupKey: group.key }),
          adapter,
          refused: refused ?? new Map(),
          narrow: narrow ?? byQuery,
          busy,
        }),
      ),
    );
  }

  let container: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  async function mount(element: ReactElement): Promise<HTMLDivElement> {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(element));
    return container;
  }

  /** Draws `element` on the root `mount` made: the same tree with other props. */
  async function rerender(element: ReactElement): Promise<void> {
    await act(async () => root!.render(element));
  }

  function unmount(): void {
    if (root !== null) act(() => root!.unmount());
    container?.remove();
    root = null;
    container = null;
  }

  const query = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const byId = (id: string): HTMLElement => {
    const el = query(id);
    if (el === null) throw new Error(`[${id}] not found`);
    return el;
  };
  const box = (id: string): HTMLInputElement => byId(id) as HTMLInputElement;
  /** Clicks as the owner can: an open popup of a press is answered with OK before anything behind it is clicked. */
  const click = async (el: Element): Promise<void> => {
    const ok = pressAlertOkOver(el);
    if (ok !== null) await act(async () => ok.click());
    await act(async () => (el as HTMLElement).click());
  };
  /** The texts an element is described by, in the order of its `aria-describedby`. */
  const describedBy = (el: Element): string[] =>
    (el.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id !== '').map((id) => document.getElementById(id)?.textContent ?? `(no #${id})`);
  /** The text an element is labelled by. */
  const labelledBy = (el: Element): string => document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent ?? '';

  return { React, act, d, Host, stubAdapter, mount, rerender, unmount, query, byId, box, click, describedBy, labelledBy };
}
