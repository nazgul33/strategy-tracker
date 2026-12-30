// The MR run page's tab in the address, and what a change of it reads from the server.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { installFetchStub, restoreFetch } from './testing/fetchStub';
import { buttonByText } from './testing/dom';
import { flush } from './testing/flush';
import { mrViewOf } from './testing/mrPending';
import { RUN, SUB_ROUTES } from './testing/runDetail';
import { installScrollShim, restoreScrollShim } from './testing/scrollShim';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { App } = await import('./App');
const { setToken } = await import('./api');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const NOTES = [
  { id: 1, runId: 1, chatId: 'web', text: 'cancel the other leg', sentAt: '2026-11-10T14:30:00.000Z' },
  { id: 2, runId: 1, chatId: 'web', text: 'sold', sentAt: '2026-11-10T14:31:00.000Z' },
];

const READS = {
  run: '/api/mr/runs/1',
  prices: '/api/mr/runs/1/price-history',
  orders: '/api/mr/runs/1/orders',
  pending: '/api/mr/pending/view',
  fills: '/api/mr/runs/1/fills',
  alerts: '/api/runs/1/notifications',
};

describe('App MR run tabs', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let gets: string[];

  const counts = () =>
    Object.fromEntries(
      Object.entries(READS).map(([key, path]) => [key, gets.filter((url) => url.split('?')[0] === path).length]),
    ) as Record<keyof typeof READS, number>;
  /** How many more of each read there are than in `before`; the reads that did not happen are left out. */
  const since = (before: ReturnType<typeof counts>) =>
    Object.fromEntries(Object.entries(counts()).flatMap(([key, n]) => (n === before[key as keyof typeof READS] ? [] : [[key, n - before[key as keyof typeof READS]]])));
  const marked = () => [...document.querySelectorAll('tbody tr[aria-current="true"]')].map((el) => el.textContent ?? '');
  const shown = () => ['Orders', 'Pending', 'Fills', 'History', 'Alerts'].filter((name) => buttonByText(name).className.includes('bg-primary'));

  async function open(hash: string) {
    window.location.hash = hash;
    await act(async () => root.render(d(App)));
    await flush();
  }

  async function click(name: string) {
    await act(async () => buttonByText(name).click());
    await flush();
  }

  async function goTo(hash: string) {
    await act(async () => {
      window.location.hash = hash;
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
  }

  beforeEach(() => {
    installScrollShim();
    installFetchStub([
      { url: '/api/mr/pending/view', json: mrViewOf() },
      { url: '/api/runs/1/notifications', json: NOTES },
      ...SUB_ROUTES,
      { url: '/api/mr/runs/1', json: RUN },
    ]);
    gets = [];
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET').toUpperCase() === 'GET') gets.push(String(input));
      return stubbed(input, init);
    }) as typeof fetch;
    setToken('test-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    setToken(null);
    window.location.hash = '';
    restoreScrollShim();
  });

  it('a click on Fills writes #/mr/1?tab=fills and adds no history entry', async () => {
    await open('#/mr/1');
    const entries = window.history.length;
    await click('Fills');
    expect(window.location.hash).toBe('#/mr/1?tab=fills');
    expect(window.history.length).toBe(entries);
    expect(shown()).toEqual(['Fills']);
  });

  it('a tab click does not remount the page', async () => {
    await open('#/mr/1');
    expect([counts().prices, counts().run]).toEqual([1, 1]);
    await click('Fills');
    expect([counts().prices, counts().run]).toEqual([1, 2]);
  });

  it('a click on Orders writes #/mr/1?tab=orders', async () => {
    await open('#/mr/1');
    await click('Orders');
    expect(window.location.hash).toBe('#/mr/1?tab=orders');
    expect(shown()).toEqual(['Orders']);
  });

  it('each tab click reads the run once and what its panel shows once', async () => {
    await open('#/mr/1');
    // The one read of the fills on opening is the price chart's.
    expect(counts()).toEqual({ run: 1, prices: 1, orders: 1, pending: 0, fills: 1, alerts: 0 });
    for (const [name, reads] of [
      ['Pending', { run: 1, pending: 1 }],
      ['Fills', { run: 1, fills: 1 }],
      ['History', { run: 1 }],
      ['Alerts', { run: 1, alerts: 1 }],
      ['Orders', { run: 1, orders: 1 }],
    ] as const) {
      const before = counts();
      await click(name);
      expect({ name, ...since(before) }).toEqual({ name, ...reads });
    }
  });

  it('a click on the tab already shown reads once, whether or not it changes the address', async () => {
    await open('#/mr/1');
    let before = counts();
    await click('Orders'); // the address gains ?tab=orders
    expect(since(before)).toEqual({ run: 1 });
    before = counts();
    await click('Orders');
    expect(since(before)).toEqual({ run: 1 });
    await click('Pending');
    before = counts();
    await click('Pending');
    expect(since(before)).toEqual({ run: 1, pending: 1 });
    await goTo('#/mr/1?tab=notifications&notice=2');
    before = counts();
    await click('Alerts'); // the address loses the notice
    expect(since(before)).toEqual({ run: 1, alerts: 1 });
  });

  it('after a click on Fills, an outside change back to #/mr/1?tab=pending shows Pending', async () => {
    await open('#/mr/1?tab=pending');
    await click('Fills');
    const before = counts();
    await goTo('#/mr/1?tab=pending');
    expect(shown()).toEqual(['Pending']);
    expect(document.querySelector('[data-testid="mrPendingReview"]')).not.toBeNull();
    expect(since(before)).toEqual({ run: 1, pending: 1 });
  });

  it('leaving the Alerts tab of #/mr/1?tab=notifications&notice=2 drops notice from the address and the highlight', async () => {
    await open('#/mr/1?tab=notifications&notice=2');
    expect(marked()).toHaveLength(1);
    await click('Fills');
    expect(window.location.hash).toBe('#/mr/1?tab=fills');
    await click('Alerts');
    expect(window.location.hash).toBe('#/mr/1?tab=notifications');
    expect(marked()).toEqual([]);
  });

  it('under StrictMode, as main.tsx mounts it, a deep link scrolls once and a tab click reads the run once and mounts the panel once', async () => {
    const spy = spyOn(window.Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    try {
      window.location.hash = '#/mr/1?tab=history';
      await act(async () => root.render(d(React.StrictMode, null, d(App))));
      await flush();
      expect(spy).toHaveBeenCalledTimes(1);
      const before = counts();
      await click('Pending');
      // One mount of the panel: StrictMode runs a mount's effects twice, so its one read is asked twice. A remount would make it four.
      expect(since(before)).toEqual({ run: 1, pending: 2 });
    } finally {
      spy.mockRestore();
    }
  });

  it('#/mr/1?tab=notifications&notice=2 then notice=1 highlights notice 1', async () => {
    await open('#/mr/1?tab=notifications&notice=2');
    const before = counts();
    await goTo('#/mr/1?tab=notifications&notice=1');
    expect(marked()).toHaveLength(1);
    expect(marked()[0]).toContain('cancel the other leg');
    expect(since(before)).toEqual({ run: 1, alerts: 1 });
  });
});
