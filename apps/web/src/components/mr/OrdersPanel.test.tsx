import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { OrderDto } from '../../api';
import { buttonByText, byId, elementByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch, type Route } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrOrdersPanel } = await import('./OrdersPanel');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const date = (day: number) => `2026-12-${String(day).padStart(2, '0')}`;

function order(id: number, tradeDate: string, over: Partial<OrderDto> = {}): OrderDto {
  return { id, runId: 7, tradeDate, kind: 'sell_loc', bucketIdx: 0, limitPrice: '1030000', shares: id, status: 'stale', skipReason: null, cancelReason: null, ...over };
}

/** One order a day from 2026-12-01, the last one open; no two alike, so there are no chains. */
const daysOf = (n: number) => Array.from({ length: n }, (_, i) => order(i + 1, date(i + 1), i === n - 1 ? { status: 'open' } : {}));

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('MrOrdersPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let list: Route;
  let requests: string[];

  beforeEach(() => {
    requests = [];
    list = { url: '/api/mr/runs/7/orders', json: [] };
    installFetchStub([list, { method: 'POST', url: '/api/mr/runs/7/orders/', json: { ok: true } }]);
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return stubbed(input, init);
    }) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const mount = async (orders: OrderDto[]) => {
    list.json = orders;
    await act(async () => root.render(d(MrOrdersPanel, { runId: 7 })));
    await flush();
  };
  const click = async (el: Element) => {
    await act(async () => (el as HTMLButtonElement).click());
    await flush();
  };
  const chooseDate = async (value: string) => {
    await act(async () => setInputValue(container.querySelector<HTMLInputElement>('input[type="date"]')!, value));
    await flush();
  };
  const headers = () => [...container.querySelectorAll<HTMLButtonElement>('th button')];
  const shownDates = () => headers().map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const openDates = () =>
    headers()
      .filter((b) => b.getAttribute('aria-expanded') === 'true')
      .map((b) => b.dataset.testid!.replace('mrDay-', ''));
  const gets = () => requests.filter((r) => r.startsWith('GET '));
  const focusWindow = async () => {
    await act(async () => void window.dispatchEvent(new window.Event('focus')));
    await flush();
  };
  const spinner = () => container.querySelector('.animate-pulse');
  /** Holds every request from now on until the returned function is called. */
  const holdRequests = () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const stubbed = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      await gate;
      return stubbed(input, init);
    }) as typeof fetch;
    return async () => {
      await act(async () => release());
      await flush();
    };
  };

  it('reads the whole list once and never asks with a date', async () => {
    await mount(daysOf(3));
    await chooseDate(date(2));
    await chooseDate(date(1));
    await click(buttonByText('All'));
    expect(requests).toEqual(['GET /api/mr/runs/7/orders']);
  });

  it('a chosen date shows that day open with its chain note and no pager', async () => {
    const chain = { shares: 78 };
    await mount([order(1, date(1), chain), order(2, date(2), chain), ...daysOf(12).slice(2)]);
    await chooseDate(date(2));
    expect(shownDates()).toEqual([date(2)]);
    expect(openDates()).toEqual([date(2)]);
    expect(container.textContent).toContain('same order since 2026-12-01, 2 days');
    expect(byId('mrDaysMore')).toBeNull();
    expect(byId('mrDaysAll')).toBeNull();

    await click(elementByTestId(`mrDay-${date(2)}`));
    expect(openDates()).toEqual([]);
    await chooseDate(date(3));
    expect(openDates()).toEqual([date(3)]);

    await click(buttonByText('All'));
    expect(shownDates().length).toBe(10);
    expect(openDates()).toEqual([date(12)]);
  });

  it('a date with no orders shows "No orders."', async () => {
    await mount(daysOf(3));
    await chooseDate(date(20));
    expect(container.textContent).toContain('No orders.');
    expect(headers()).toEqual([]);
  });

  it('twelve days show ten, then twelve after "Show 10 more days"', async () => {
    await mount(daysOf(12));
    expect(shownDates()).toEqual(Array.from({ length: 10 }, (_, i) => date(12 - i)));
    expect(openDates()).toEqual([date(12)]);
    expect(container.textContent).toContain('10 of 12 days');
    await click(buttonByText('Show 10 more days'));
    expect(shownDates().length).toBe(12);
    expect(byId('mrDaysMore')).toBeNull();
  });

  it('a cancel keeps the opened days open', async () => {
    const orders = daysOf(12);
    await mount(orders);
    await click(elementByTestId('mrDaysMore'));
    await click(elementByTestId(`mrDay-${date(1)}`));

    list.json = orders.map((o) => (o.id === 12 ? { ...o, status: 'cancelled', cancelReason: 'broker-filled' } : o));
    await click(buttonByText('Cancel'));
    await click(buttonByText('Cancel order'));

    expect(requests.filter((r) => r.startsWith('POST '))).toEqual(['POST /api/mr/runs/7/orders/12/cancel']);
    expect(gets().length).toBe(2);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('2026-12-12 · 1 order · 1 cancelled');
    expect(shownDates().length).toBe(12);
    expect(openDates()).toEqual([date(12), date(1)]);
  });

  it('a new day on the server shows after the window regains focus, with the open days kept', async () => {
    await mount(daysOf(3));
    await click(elementByTestId(`mrDay-${date(1)}`));
    const table = container.querySelector('table');

    list.json = daysOf(4);
    const release = holdRequests();
    await focusWindow();
    // While it is read, the list held stays: no spinner in its place.
    expect(spinner()).toBeNull();
    expect(container.querySelector('table')).toBe(table);
    expect(shownDates()).toEqual([date(3), date(2), date(1)]);
    await release();

    expect(gets().length).toBe(2);
    expect(shownDates()).toEqual([date(4), date(3), date(2), date(1)]);
    expect(openDates()).toEqual([date(4), date(3), date(1)]);
  });

  it('a date chosen after a focus re-read finds the new day\'s orders', async () => {
    await mount(daysOf(3));
    list.json = daysOf(4);
    await focusWindow();
    await chooseDate(date(4));
    expect(shownDates()).toEqual([date(4)]);
    expect(container.textContent).not.toContain('No orders.');
  });

  it('a re-read keeps the days shown, the chosen date and an open cancel dialog', async () => {
    await mount(daysOf(12));
    await click(elementByTestId('mrDaysMore'));
    await chooseDate(date(12));
    await click(buttonByText('Cancel'));
    const dialog = document.querySelector('[role="dialog"]')!;
    const reason = dialog.querySelector('select')!;
    await act(async () => {
      reason.value = 'other';
      reason.dispatchEvent(new window.Event('change', { bubbles: true }));
    });

    list.json = daysOf(13);
    await focusWindow();

    expect(gets().length).toBe(2);
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);
    expect(reason.value).toBe('other');
    expect(container.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe(date(12));
    expect(shownDates()).toEqual([date(12)]);
    await click(buttonByText('All'));
    expect(shownDates().length).toBe(13);
  });

  it('a failed re-read keeps the list and shows the error above it', async () => {
    await mount(daysOf(12));
    list.status = 500;
    await focusWindow();

    const alert = container.querySelector('[role="alert"]')!;
    const table = container.querySelector('table')!;
    expect(alert.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(shownDates().length).toBe(10);
    expect(byId('mrDaysAll')).not.toBeNull();
    expect(byId('mrDaysMore')).not.toBeNull();

    list.status = 200;
    list.json = daysOf(13);
    await click(buttonByText('Retry'));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(shownDates()[0]).toBe(date(13));
  });

  it('a failed first load offers Retry, which reads the list again', async () => {
    list.status = 500;
    await mount(daysOf(3));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
    expect(container.textContent).not.toContain('No orders.');
    expect(byId('mrDaysAll')).toBeNull();

    list.status = 200;
    await click(buttonByText('Retry'));
    expect(gets().length).toBe(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(shownDates()).toEqual([date(3), date(2), date(1)]);
  });

  it('shows the spinner until the first load is back', async () => {
    const release = holdRequests();
    list.json = daysOf(1);
    await act(async () => root.render(d(MrOrdersPanel, { runId: 7 })));
    expect(spinner()).not.toBeNull();
    expect(container.textContent).not.toContain('No orders.');
    await release();
    expect(spinner()).toBeNull();
    expect(shownDates()).toEqual([date(1)]);
  });

  it('a change of refreshKey reads the list again, the same key again does not', async () => {
    list.json = daysOf(2);
    const render = async (refreshKey: number) => {
      await act(async () => root.render(d(MrOrdersPanel, { runId: 7, refreshKey })));
      await flush();
    };
    await render(3);
    await render(3);
    expect(gets().length).toBe(1);
    await render(4);
    await render(4);
    expect(gets().length).toBe(2);
  });

  it('one day: it is open and there is no pager', async () => {
    await mount(daysOf(1));
    expect(openDates()).toEqual([date(1)]);
    expect(byId('mrDaysMore')).toBeNull();
    expect(byId('mrDaysAll')!.textContent).toBe('Fold all');
  });

  it('no orders: the empty note and no "Open all"', async () => {
    await mount([]);
    expect(container.textContent).toContain('No orders.');
    expect(byId('mrDaysAll')).toBeNull();
    expect(byId('mrDaysMore')).toBeNull();
  });
});
