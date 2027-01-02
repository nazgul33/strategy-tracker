// The bulk actions over a list of mean-reversion runs, and the close dialog's words.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunDto } from '../api.types';
import { openSplit } from '../testing/splitPause';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunsPage } = await import('./MrRuns');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const RUN: RunDto = {
  id: 1, strategyKey: 'mean-reversion', ticker: 'QQQ', name: 'Test run', poolCents: 100_000, costPpm: 700,
  buyGapPpm: 25_000, sellGapPpm: 10_000, cutLossPpm: 35_000, status: 'active', stateJson: '{}', createdAt: '2026-11-01T00:00:00Z',
};

const RUNS: RunDto[] = [
  RUN,
  { ...RUN, id: 2, name: 'Paused run', status: 'paused' },
  { ...RUN, id: 3, name: 'Second run' },
  { ...RUN, id: 4, name: 'Untouched run' },
  { ...RUN, id: 5, name: 'Untouched paused run', status: 'paused' },
];

describe('MrRunsPage bulk actions', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: ReturnType<typeof installFetchStub>;

  const click = async (element: Element | null | undefined) => {
    await act(async () => (element as HTMLElement).click());
    await flush();
  };
  const tick = (name: string) => click(container.querySelector(`input[aria-label="${name}"]`));
  const button = (label: string, within: ParentNode = container) =>
    [...within.querySelectorAll('button')].find((b) => b.textContent!.startsWith(label));
  const tickSome = async () => {
    const filter = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      filter.value = 'all';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    for (const name of ['Test run', 'Paused run', 'Second run']) await tick(name);
  };
  const posted = (ids: number[], status: string) => [{ method: 'POST', url: '/api/mr/runs/bulk-status', body: { ids, status } }];

  beforeEach(async () => {
    calls = installFetchStub([
      { method: 'POST', url: '/api/mr/runs/bulk-status', json: { updated: 1, cancelledOrders: 2 } },
      { url: '/api/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/mr/runs', json: RUNS },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(React.createElement(MrRunsPage)));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('asks with the order cancel in the words', async () => {
    await act(async () => (container.querySelector('input[aria-label="Test run"]') as HTMLInputElement).click());
    const close = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Close (1)');
    await act(async () => close!.click());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'Closing is final. Close 1 runs? Their open orders are cancelled here; cancel any still live at your broker.',
    );
  });

  it.each([
    ['Pause', [1, 3], 'paused'],
    ['Resume', [2], 'active'],
  ])('%s posts only the ticked runs it applies to', async (label, ids, status) => {
    await tickSome();
    await click(button(label));
    expect([...calls]).toEqual(posted(ids, status));
  });

  it('Close posts the ticked runs only after Confirm', async () => {
    await tickSome();
    await click(button('Close'));
    expect([...calls]).toEqual([]);
    await click(button('Confirm', document.querySelector('[role="dialog"]')!));
    expect([...calls]).toEqual(posted([1, 2, 3], 'closed'));
  });

  it('a bulk Resume names the runs that stay paused', async () => {
    restoreFetch();
    installFetchStub([
      {
        method: 'POST', url: '/api/mr/runs/bulk-status',
        json: { updated: 1, refused: [{ id: 2, name: 'Paused run', split: openSplit() }, { id: 5, name: 'Untouched paused run', split: openSplit() }] },
      },
      { url: '/api/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/mr/runs', json: RUNS },
    ]);
    await tickSome();
    await tick('Untouched paused run');
    await click(button('Resume'));
    const text = container.querySelector('[data-testid="bulkRefused"]')!.textContent;
    expect(text).toBe('2 runs stay paused, because their split is not answered: Paused run, Untouched paused run');
    expect(container.textContent).toContain('1 run updated');
  });

  it('a bulk Resume says each reason for no orders once, with its runs', async () => {
    restoreFetch();
    installFetchStub([
      {
        method: 'POST', url: '/api/mr/runs/bulk-status',
        json: {
          updated: 3, refused: [],
          noOrders: [
            { id: 2, name: 'Paused run', ticker: 'SOXL', today: { kind: 'none', why: 'no-close' } },
            { id: 5, name: 'Untouched paused run', ticker: 'TQQQ', today: { kind: 'none', why: 'blocked' } },
            { id: 7, name: 'Third run', ticker: 'TQQQ', today: { kind: 'none', why: 'no-close' } },
          ],
        },
      },
      { url: '/api/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/mr/runs', json: RUNS },
    ]);
    await tickSome();
    await click(button('Resume'));
    expect([...container.querySelectorAll('[data-testid="todayAnswerNote"]')].map((n) => n.textContent)).toEqual([
      'There is no last close yet, so no orders go out now. Run the morning pipeline again once there is one. (Paused run, Third run)',
      'No new orders go out now. See the run page. (Untouched paused run)',
    ]);
  });

  it('more than one run updated is counted in the plural', async () => {
    restoreFetch();
    installFetchStub([
      { method: 'POST', url: '/api/mr/runs/bulk-status', json: { updated: 2 } },
      { url: '/api/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/mr/runs', json: RUNS },
    ]);
    await tickSome();
    await click(button('Pause'));
    expect(container.textContent).toContain('2 runs updated');
  });

  it('a bulk answer without refused runs shows no such line', async () => {
    await tickSome();
    await click(button('Pause'));
    expect(container.querySelector('[data-testid="bulkRefused"]')).toBeNull();
  });

  it('a bulk Resume names the runs it could not resume, and one refused run in the singular', async () => {
    restoreFetch();
    installFetchStub([
      {
        method: 'POST', url: '/api/mr/runs/bulk-status',
        json: { updated: 0, refused: [{ id: 2, name: 'Paused run', split: openSplit() }], failed: [{ id: 5, name: 'Untouched paused run' }] },
      },
      { url: '/api/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/mr/runs', json: RUNS },
    ]);
    await tickSome();
    await tick('Untouched paused run');
    await click(button('Resume'));
    expect(container.querySelector('[data-testid="bulkRefused"]')!.textContent).toBe('1 run stays paused, because its split is not answered: Paused run');
    expect(container.querySelector('[data-testid="bulkFailed"]')!.textContent).toBe('This run could not be resumed: Untouched paused run. Try again.');
    // the next bulk action clears both
    await tickSome();
    restoreFetch();
    installFetchStub([
      { method: 'POST', url: '/api/mr/runs/bulk-status', json: { updated: 0, failed: [{ id: 2, name: 'Paused run' }, { id: 5, name: 'Untouched paused run' }] } },
      { url: '/api/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/mr/runs', json: RUNS },
    ]);
    await click(button('Resume'));
    expect(container.querySelector('[data-testid="bulkRefused"]')).toBeNull();
    expect(container.querySelector('[data-testid="bulkFailed"]')!.textContent).toBe('These runs could not be resumed: Paused run, Untouched paused run. Try again.');
  });
});
