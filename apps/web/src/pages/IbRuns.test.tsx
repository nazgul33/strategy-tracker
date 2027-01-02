// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { accountsRoute } from '../testing/brokerAccounts';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { IB_SUMMARY, IB_SUMMARY_REVERSE } from '../testing/ib';
import { openSplit, PAUSE_LINE, STAYS_TEXT } from '../testing/splitPause';
import { SETTINGS_ROUTE } from '../testing/vr';
import { buttonByText, inputByTestId, setInputValue } from '../testing/dom';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunsPage } = await import('./IbRuns');
const { resetDefaultCostMemo } = await import('../defaultcost');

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

let listGets = 0;
const list = {
  url: '/api/ib/runs',
  status: 200,
  get json(): unknown {
    listGets += 1;
    return this.body;
  },
  body: [IB_SUMMARY, IB_SUMMARY_REVERSE] as unknown,
};

describe('IbRunsPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;

  const render = async () => {
    await act(async () => root.render(d(IbRunsPage)));
    await flush();
  };
  const cells = (row: Element) => [...row.querySelectorAll('td')].map((td) => td.textContent ?? '');

  beforeEach(() => {
    resetDefaultCostMemo();
    listGets = 0;
    list.status = 200;
    list.body = [IB_SUMMARY, IB_SUMMARY_REVERSE];
    stub = installFetchStub([{ method: 'POST', url: '/api/ib/runs', status: 201, json: { id: 7 } }, SETTINGS_ROUTE, accountsRoute([]), list]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists the runs with formatted money, the mode and T', async () => {
    await render();
    expect(container.querySelector('h1')?.textContent).toBe('IB runs');
    expect([...container.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Run',
      'Status',
      'Cycle',
      'Mode',
      'T',
      'Shares',
      'Cash',
      'Value',
    ]);
    const rows = [...container.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(2);
    expect(cells(rows[0]!)).toEqual(['SOXL infiniteSOXL', 'Active', '1', 'First half', '1.000', '8', '$5,131.20', '$5,611.20']);
    expect(container.querySelector('a[href="#/ib/5"]')?.textContent).toBe('SOXL infinite');
    expect(container.querySelector('a[href="#/ib/6"]')).toBeTruthy();
  });

  it('words the reverse mode with its day and shows a dash for a value that is not known', async () => {
    await render();
    const reverse = [...container.querySelectorAll('tbody tr')][1]!;
    expect(cells(reverse)).toEqual(['TQQQ infiniteTQQQ', 'Active', '2', 'Reverse day 2', '32.810', '190', '$2,177.88', '—']);
  });

  it('shows the open split question, also for a run he paused, and on no other run', async () => {
    list.body = [
      IB_SUMMARY,
      { ...IB_SUMMARY_REVERSE, status: 'paused', pauseCause: 'split', splitHold: openSplit() },
      { ...IB_SUMMARY_REVERSE, id: 8, status: 'paused', pauseCause: null, splitHold: openSplit({ question: false }) },
    ];
    await render();
    const [first, held, own] = [...container.querySelectorAll('tbody tr')];
    expect(cells(held!)[1]).toBe(`Paused${PAUSE_LINE}`);
    expect(cells(own!)[1]).toBe(`PausedPaused: split 2 for 1, check the count and resume${STAYS_TEXT}`);
    expect(cells(first!)[1]).toBe('Active');
  });

  it('says under "Active" why today\'s price blocks a run\'s orders', async () => {
    list.body = [{ ...IB_SUMMARY, blocked: 'split-jump' }, { ...IB_SUMMARY_REVERSE, blocked: 'price-old-terms' }];
    await render();
    const [jump, old] = [...container.querySelectorAll('tbody tr')];
    expect(cells(jump!)[1]).toBe("ActiveNo orders yet for this day: today's price moved like a stock split. Answer it on the run page.");
    expect(cells(old!)[1]).toBe("ActiveNo orders yet for this day: today's price does not fit the split this run counts.");
  });

  it('shows a badge with the days to settle on a run with open assumed days, linked to its Pending tab, and on no other', async () => {
    list.body = [{ ...IB_SUMMARY, pendingCount: 3 }, { ...IB_SUMMARY_REVERSE, pendingCount: 1 }, { ...IB_SUMMARY_REVERSE, id: 8, pendingCount: 0 }];
    await render();
    const [many, one, none] = [...container.querySelectorAll('tbody tr')];
    expect(cells(many!)[1]).toBe('Active3 days wait to be settled');
    expect(cells(one!)[1]).toBe('Active1 day waits to be settled');
    expect(cells(none!)[1]).toBe('Active');
    expect(many!.querySelector('a[href="#/ib/5?tab=pending"]')!.textContent).toBe('3 days wait to be settled');
    expect(one!.querySelector('a[href="#/ib/6?tab=pending"]')!.textContent).toBe('1 day waits to be settled');
    expect(none!.querySelector('a[href*="tab=pending"]')).toBeNull();
  });

  it('shows the badge next to the split line, and on a closed run too, which keeps the days it was closed on', async () => {
    list.body = [
      { ...IB_SUMMARY, status: 'paused', pauseCause: 'split', splitHold: openSplit(), pendingCount: 2 },
      { ...IB_SUMMARY_REVERSE, status: 'closed', pendingCount: 2 },
    ];
    await render();
    const [held, closed] = [...container.querySelectorAll('tbody tr')];
    expect(cells(held!)[1]).toBe(`Paused${PAUSE_LINE}2 days wait to be settled`);
    expect(closed!.querySelector('a[href="#/ib/6?tab=pending"]')!.textContent).toBe('2 days wait to be settled');
    expect(cells(closed!)[1]).toBe('Closed2 days wait to be settled');
  });

  it('badges a run with waiting screenshot fills too, one badge for each count above 0, each linked to the Pending tab', async () => {
    list.body = [
      { ...IB_SUMMARY, waitingCount: 2 },
      { ...IB_SUMMARY_REVERSE, pendingCount: 1, waitingCount: 1 },
      { ...IB_SUMMARY_REVERSE, id: 8 },
    ];
    await render();
    const [only, both, none] = [...container.querySelectorAll('tbody tr')];
    expect(cells(only!)[1]).toBe('Active2 screenshot fills waiting');
    expect(only!.querySelector('a[href="#/ib/5?tab=pending"]')!.textContent).toBe('2 screenshot fills waiting');
    expect(cells(both!)[1]).toBe('Active1 day waits to be settled1 screenshot fill waiting');
    expect(both!.querySelectorAll('a[href="#/ib/6?tab=pending"]')).toHaveLength(2);
    expect(cells(none!)[1]).toBe('Active');
    expect(none!.querySelector('a[href*="tab=pending"]')).toBeNull();
  });

  it('badges a closed run that has only waiting screenshot fills and no assumed day', async () => {
    list.body = [{ ...IB_SUMMARY_REVERSE, status: 'closed', pendingCount: 0, waitingCount: 2 }];
    await render();
    const [closed] = [...container.querySelectorAll('tbody tr')];
    expect(cells(closed!)[1]).toBe('Closed2 screenshot fills waiting');
    expect(closed!.querySelector('a[href="#/ib/6?tab=pending"]')!.textContent).toBe('2 screenshot fills waiting');
    expect(closed!.querySelector('[data-testid="ibRunPending-6"]')).toBeNull();
  });

  it('shows the empty note', async () => {
    list.body = [];
    await render();
    expect(container.textContent).toContain('No IB runs yet.');
    expect(container.querySelector('table')).toBeNull();
  });

  it('shows a server error and recovers on Retry', async () => {
    list.status = 500;
    list.body = {};
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(SERVER_ERROR);
    list.status = 200;
    list.body = [IB_SUMMARY];
    await act(async () => buttonByText('Retry').click());
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain('SOXL infinite');
  });

  it('opens the create form focused on the name, and Escape does not close it', async () => {
    await render();
    await act(async () => buttonByText('New IB run').click());
    await flush();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog!.textContent).toContain('New IB run');
    expect(document.activeElement).toBe(inputByTestId('ibNameInput'));

    await act(async () => setInputValue(inputByTestId('ibNameInput'), 'Typed'));
    await act(async () => {
      document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(inputByTestId('ibNameInput').value).toBe('Typed');
  });

  it('Cancel closes the form without reloading the list', async () => {
    await render();
    await act(async () => buttonByText('New IB run').click());
    await flush();
    const before = listGets;
    await act(async () => buttonByText('Cancel').click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(listGets).toBe(before);
  });

  it('creating a run shows the link to it, and closing the form reloads the list', async () => {
    await render();
    await act(async () => buttonByText('New IB run').click());
    await flush();
    await act(async () => setInputValue(inputByTestId('ibTickerInput'), 'soxl'));
    await act(async () => setInputValue(inputByTestId('ibPoolInput'), '10000'));
    await act(async () => buttonByText('Create').click());
    await flush();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.url).toBe('/api/ib/runs');
    const link = document.querySelector('[role="status"] a[href="#/ib/7"]') as HTMLAnchorElement;
    expect(link.textContent).toBe('#7');
    const before = listGets;
    await act(async () => buttonByText('Cancel').click());
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(listGets).toBeGreaterThan(before);
  });
});
