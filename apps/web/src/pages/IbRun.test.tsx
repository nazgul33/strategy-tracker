// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { buttonByText, byId } from '../testing/dom';
import { flush } from '../testing/flush';
import { holdNext } from '../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_ASSUMED_SPLIT, IB_DETAIL, IB_HELD_DETAIL } from '../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const SERVER_ERROR = 'The server had a problem (http-500). Try again; if it keeps failing, check the server log.';

let detail: unknown = IB_DETAIL;
let detailStatus = 200;
let detailGets = 0;
let noticeGets = 0;

const routes = () => [
  {
    url: '/notifications',
    get json() {
      noticeGets += 1;
      return [{ id: 1, runId: 5, chatId: '42', text: 'Orders sent', sentAt: '2026-12-08 04:30:00' }];
    },
  },
  { url: '/cycles', json: [] },
  { url: '/fills', json: [] },
  { url: '/corrections', json: [] },
  {
    url: '/api/ib/runs/5',
    get status() {
      return detailStatus;
    },
    get json() {
      detailGets += 1;
      return detail;
    },
  },
];

const summary = () => byId('ibSummary')!;
const valueEl = (label: string) =>
  [...summary().querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === label)!
    .nextElementSibling as HTMLElement;
const stat = (label: string) => valueEl(label).textContent;
const rows = () =>
  [...document.querySelectorAll('[data-testid="ibOrderRow"]')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));

describe('IbRunPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const findButton = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
  const render = async () => {
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  };
  const click = async (text: string) => {
    await act(async () => buttonByText(text).click());
    await flush();
  };

  beforeEach(() => {
    detail = IB_DETAIL;
    detailStatus = 200;
    detailGets = 0;
    noticeGets = 0;
    installFetchStub(routes());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('renders the header, every stat, the orders and their explanation for the first-half case', async () => {
    await render();
    expect(byId('ib-run-page')!.getAttribute('data-run-id')).toBe('5');
    const h1 = document.querySelector('h1')!.textContent!;
    for (const want of ['SOXL infinite', 'SOXL', 'Active']) expect(h1).toContain(want);
    expect(stat('Mode')).toBe('First half');
    expect(stat('T')).toBe('1.000');
    expect(stat('Star %')).toBe('18%');
    expect(stat('Star price')).toBe('$71.81');
    expect(stat('Average price')).toBe('$60.86');
    expect(stat('Shares')).toBe('8');
    expect(stat('Cash')).toBe('$5,131.20');
    expect(stat('Unit')).toBe('$500.00');
    expect(stat('Reference price')).toBe('$60.00');
    expect(valueEl('Reference price').nextElementSibling!.textContent).toContain('pre-market');

    expect(document.querySelector('h2')!.textContent).toBe('Orders for 2026-12-08');
    const table = rows().map((r) => [r[2], r[3]]);
    expect(table).toEqual([
      ['3', '$71.80'],
      ['5', '$60.86'],
      ['1', '$55.55'],
      ['1', '$50.00'],
      ['1', '$45.45'],
      ['2', '$71.81'],
      ['6', '$73.04'],
    ]);
    expect(rows()[6]![1]).toBe('Limit order');
    expect(rows()[6]![4]).toBe('Take profit');
    expect(document.querySelectorAll('[data-testid="ibExplain"] li')).toHaveLength(12);
    expect(byId('ibHoldBanner')).toBeNull();
    expect(byId('ibSplitBanner')).toBeNull();
    expect(byId('ibPlanBasis')).toBeNull();
  });

  it('shows the five parts in order: header, summary, orders, tabs', async () => {
    await render();
    const order = ['h1', '[data-testid="ibSummary"]', '[data-testid="ibOrdersPanel"]', '[data-testid="ibTab-fills"]'];
    const position = (selector: string) => [...container.querySelectorAll('*')].indexOf(container.querySelector(selector)!);
    const places = order.map(position);
    expect(places.every((p) => p >= 0)).toBe(true);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  it('shows the hold banner above the summary for a run with an open split, with no Resume while it asks', async () => {
    detail = IB_HELD_DETAIL;
    await render();
    expect(byId('ibHoldBanner')).not.toBeNull();
    // the server refuses it while the split has no answer
    expect(findButton('Resume')).toBeUndefined();
    expect(findButton('Close')).toBeDefined();
    expect(byId('ibBlocked')!.textContent).toBe('No orders for this day: the run is paused or closed.');
    expect(container.querySelector('table')).toBeNull();
  });

  it('shows the assumed-split banner under the hold banner, above the summary', async () => {
    detail = { ...IB_HELD_DETAIL, plan: { ...IB_HELD_DETAIL.plan, assumedSplits: [IB_ASSUMED_SPLIT] } };
    await render();
    expect(byId('ibSplitBanner')!.textContent).toContain('The price provider reports a 2-for-1 split on 2026-12-08.');
    expect(byId('ibSplitAsAssumed-2026-12-08')).not.toBeNull();
    expect(byId('ibHoldBanner')!.nextElementSibling).toBe(byId('ibSplitBanner'));
    expect(byId('ibSplitBanner')!.nextElementSibling!.contains(byId('ibSummary'))).toBe(true);
  });

  it('keeps the root attributes while loading and then shows the run', async () => {
    const hold = holdNext('GET', '/api/ib/runs/5');
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    expect(container.textContent).toBe('…');
    expect(document.querySelector('[data-testid="ib-run-page"][data-run-id="5"]')).not.toBeNull();
    hold.release();
    await flush();
    expect(container.textContent).toContain('SOXL infinite');
  });

  it('shows a server error with Retry, keeps the root attributes, and recovers', async () => {
    detailStatus = 500;
    detail = {};
    await render();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(SERVER_ERROR);
    expect(document.querySelector('[data-testid="ib-run-page"][data-run-id="5"]')).not.toBeNull();
    detailStatus = 200;
    detail = IB_DETAIL;
    await click('Retry');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(byId('ibSummary')).not.toBeNull();
  });

  it('lists the tabs, starts on Fills and shows each panel when selected', async () => {
    await render();
    const tabs = [...document.querySelectorAll('[data-testid^="ibTab-"]')].map((b) => b.textContent);
    expect(tabs).toEqual(['Fills', 'Pending', 'Corrections', 'Cycles', 'Alerts']);
    expect(byId('ibFillsPanel')).not.toBeNull();
    const before = detailGets;

    await click('Corrections');
    expect(byId('ibCorrectionsPanel')).not.toBeNull();
    expect(byId('ibFillsPanel')).toBeNull();
    expect(detailGets).toBe(before + 1);

    await click('Cycles');
    expect(byId('ibRunCyclesPanel')).not.toBeNull();
    expect(byId('ibTab-log')).toBeNull();
    await click('Alerts');
    expect(byId('ibRunCyclesPanel')).toBeNull();
  });

  it('loads the Alerts tab when it is selected', async () => {
    await render();
    expect(noticeGets).toBe(0);
    await click('Alerts');
    expect(noticeGets).toBe(1);
    expect(container.textContent).toContain('Orders sent');
    expect(byId('ibFillsPanel')).toBeNull();
  });
});
