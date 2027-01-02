// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { DashboardDto, DashboardGroupDto, DashboardRowDto } from '../api.dashboard';
import { BEHIND, DASH, HINT, IB, IDLE, MR, NVDA_IB, SOXL, TQQQ, TQQQ_VR, VR, dash, dashReads, ibFull, ibGroup, mrGroup, vrGroup } from '../testing/dashboard';
import { buttonByText } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { openSplit, PAUSE_LINE, STAYS_TEXT } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { DashboardPage } = await import('./Dashboard');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('DashboardPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async () => {
    await act(async () => root.render(d(DashboardPage)));
    await flush();
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => q(id)?.textContent;
  const cells = (row: Element | null) => [...row!.querySelectorAll('td')].map((td) => td.textContent ?? '');
  const row = (strategy: string, id: number) => q(`dashRow-${strategy}-${id}`);
  const body = (groups: [DashboardGroupDto, DashboardGroupDto, DashboardGroupDto], closeDate: string | null = '2026-11-25', closesBehind = false): DashboardDto => ({
    today: '2026-11-26', closeDate, closesBehind, groups,
  });

  beforeEach(() => {
    dashReads.n = 0;
    dash.status = 200;
    dash.body = DASH;
    installFetchStub([dash]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the closes date, a card per strategy in the order received with its total, and the rows with formatted money', async () => {
    await render();
    expect(text('dashClosesOf')).toBe('closes of 2026-11-25');
    const sections = [...container.querySelectorAll('section')].map((s) => s.getAttribute('data-testid'));
    expect(sections).toEqual(['dashGroup-mean-reversion', 'dashGroup-value-rebalancing', 'dashGroup-infinite-buying']);
    expect(text('dashTotal-mean-reversion')).toBe('$48,210.33');
    expect(text('dashTotal-value-rebalancing')).toBe('$31,902.75');
    expect(q('dashGroup-mean-reversion')!.textContent).toContain('Mean reversion');
    expect(q('dashGroup-value-rebalancing')!.textContent).toContain('Value Rebalancing');
    const heads = (g: string) => [...q(g)!.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads('dashGroup-mean-reversion')).toEqual(['Run', 'Ticker', 'Status', 'Shares', 'Close', 'Stock value', 'Cash', 'Value', 'Waiting']);
    expect(heads('dashGroup-value-rebalancing')[6]).toBe('Pool');
    expect(cells(row(MR, 1))).toEqual(['SOXL main', 'SOXL', 'Active', '118', '$36.18', '$4,269.24', '$20,105.10', '$24,374.34', '']);
    expect(cells(row(MR, 2))).toEqual(['TQQQ swing', 'TQQQ', 'Paused', '95', '$71.40', '$6,783.00', '$17,052.99', '$23,835.99', '2']);
    expect(cells(row(VR, 7))).toEqual(['TQQQ VR', 'TQQQ', 'Active', '277', '$71.40', '$19,777.80', '$12,124.95', '$31,902.75', '2']);
    const ib = q('dashGroup-infinite-buying')!;
    expect(ib.querySelector('h2')?.textContent).toBe('Infinite Buying');
    expect(ib.textContent).toContain('No active or paused runs.');
    expect(text('dashTotal-infinite-buying')).toBe('$0.00');
    expect(ib.querySelector('table')).toBeNull();
  });

  it("links each run to its page and a waiting count to its pending list (IB's and VR's on the run's Pending tab); zero renders nothing", async () => {
    const waiting: DashboardRowDto = { ...NVDA_IB, id: 302, name: 'NVDA two', waiting: 2 };
    dash.body = body([mrGroup, vrGroup, { ...ibFull, runs: [...ibFull.runs, waiting] }]);
    await render();
    expect(container.querySelector('a[href="#/mr/1"]')?.textContent).toBe('SOXL main');
    expect(container.querySelector('a[href="#/vr/7"]')?.textContent).toBe('TQQQ VR');
    expect(container.querySelector('a[href="#/ib/301"]')?.textContent).toBe('NVDA infinite');
    const mrWaiting = q('dashWaiting-mean-reversion-2');
    expect(mrWaiting?.getAttribute('href')).toBe('#/mr/pending');
    expect(mrWaiting?.textContent).toBe('2');
    expect(q('dashWaiting-value-rebalancing-7')?.getAttribute('href')).toBe('#/vr/7?tab=pending');
    expect(q('dashWaiting-infinite-buying-302')?.getAttribute('href')).toBe('#/ib/302?tab=pending');
    expect(q('dashWaiting-infinite-buying-302')?.textContent).toBe('2');
    expect(cells(row(IB, 302)).at(-1)).toBe('2');
    expect(row(MR, 1)!.querySelector('[data-testid^="dashWaiting"]')).toBeNull();
    expect(cells(row(MR, 1)).at(-1)).toBe('');
    expect(row(IB, 301)!.querySelector('[data-testid^="dashWaiting"]')).toBeNull();
    const heads = [...q('dashGroup-infinite-buying')!.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['Run', 'Ticker', 'Status', 'Shares', 'Close', 'Stock value', 'Cash', 'Value', 'Waiting']);
    expect(text('dashTotal-infinite-buying')).toBe('$2,059.00');
    expect(cells(row(IB, 301))).toEqual(['NVDA infinite', 'NVDA', 'Active', '9', '$12.00', '$108.00', '$1,951.00', '$2,059.00', '']);
  });

  it('a missing close shows the mark and a blank stock value and marks its card incomplete; a row with no shares has no mark', async () => {
    const missing: DashboardRowDto = { ...SOXL, close: null, closeDate: null, closeMark: 'missing', stockCents: null, valueCents: 2010510 };
    dash.body = body([{ ...mrGroup, totalCents: 4394109, incomplete: true, runs: [missing, TQQQ, IDLE] }, vrGroup, ibGroup]);
    await render();
    expect(cells(row(MR, 1))).toEqual(['SOXL main', 'SOXL', 'Active', '118', 'close missing', '', '$20,105.10', '$20,105.10', '']);
    expect(row(MR, 1)!.textContent).not.toContain('—');
    expect(text('dashIncomplete-mean-reversion')).toBe('Incomplete: shares without a stored close are not counted.');
    expect(text('dashTotal-mean-reversion')).toBe('$43,941.09');
    expect(q('dashIncomplete-value-rebalancing')).toBeNull();
    expect(cells(row(MR, 3))).toEqual(['Idle', 'SOXL', 'Active', '0', '', '$0.00', '$1,000.00', '$1,000.00', '']);
    expect(row(MR, 3)!.querySelector('[data-testid="dashCloseMissing"]')).toBeNull();
    expect(row(MR, 3)!.querySelector('[data-testid="dashCloseOlder"]')).toBeNull();
  });

  it('the lists and the Dashboard show the open question, also for a run he paused', async () => {
    const open: DashboardRowDto = {
      ...TQQQ_VR, status: 'paused', close: null, closeDate: null, closeMark: null, stockCents: null, valueCents: 1212495, splitHold: openSplit(), pauseCause: 'split',
    };
    const own: DashboardRowDto = { ...SOXL, status: 'paused', splitHold: openSplit(), pauseCause: null, shares: 0, stockCents: 0, close: null, closeDate: null };
    dash.body = body([{ ...mrGroup, runs: [own] }, { ...vrGroup, totalCents: 1212495, incomplete: true, runs: [open] }, ibGroup]);
    await render();
    expect(cells(row(VR, 7))).toEqual(['TQQQ VR', 'TQQQ', `Paused${PAUSE_LINE}`, '277', '', '', '$12,124.95', '$12,124.95', '2']);
    expect(text('dashSplitHold-value-rebalancing')).toBe(
      'Incomplete: the shares of a run with an open split are not counted. Answer the split, or check the count and resume.',
    );
    expect(q('dashIncomplete-value-rebalancing')).toBeNull();
    // no shares: it keeps its value, so its card has no note
    expect(cells(row(MR, 1))[2]).toBe(`Paused${PAUSE_LINE}${STAYS_TEXT}`);
    expect(q('dashSplitHold-mean-reversion')).toBeNull();
  });

  it('an IB row with an open split keeps its value and says the split', async () => {
    const held: DashboardRowDto = { ...NVDA_IB, splitHold: openSplit({ question: false, found: 'recorded' }), pauseCause: null };
    dash.body = body([mrGroup, vrGroup, { ...ibFull, runs: [held] }]);
    await render();
    expect(cells(row(IB, 301))[2]).toBe('ActivePaused: split 2 for 1, check the count and resume');
    expect(cells(row(IB, 301))[5]).toBe('$108.00');
    expect(q('dashSplitHold-infinite-buying')).toBeNull();
  });

  it('an older close shows its own date and the mark, and its card says so; a sub-cent close shows up to four decimals', async () => {
    const sub: DashboardRowDto = { ...SOXL, close: '361812' };
    const older: DashboardRowDto = { ...TQQQ_VR, close: '714001', closeDate: '2026-11-24', closeMark: 'older' };
    dash.body = body([{ ...mrGroup, runs: [sub] }, { ...vrGroup, olderClose: true, runs: [older] }, ibGroup]);
    await render();
    expect(cells(row(MR, 1))[4]).toBe('$36.1812');
    expect(cells(row(VR, 7))[4]).toBe('$71.4001older close (2026-11-24)');
    expect(row(VR, 7)!.querySelector('[data-testid="dashCloseOlder"]')).not.toBeNull();
    expect(text('dashOlderClose-value-rebalancing')).toBe('Some shares are valued at an older close.');
    expect(q('dashOlderClose-mean-reversion')).toBeNull();
    expect(q('dashIncomplete-value-rebalancing')).toBeNull();
    expect(text('dashClosesOf')).toBe('closes of 2026-11-25');
  });

  it('a negative Pool is in the warning tone; a positive one, and a negative cash of another strategy, are not', async () => {
    const negative: DashboardRowDto = { ...TQQQ_VR, cashCents: -1500, valueCents: 1976280 };
    const mrNegative: DashboardRowDto = { ...SOXL, cashCents: -1 };
    dash.body = body([{ ...mrGroup, runs: [mrNegative] }, { ...vrGroup, runs: [negative] }, ibGroup]);
    await render();
    expect(row(VR, 7)!.querySelectorAll('td')[6]!.className).toContain('text-warning');
    expect(cells(row(VR, 7))[6]).toBe('-$15.00');
    expect(row(MR, 1)!.querySelectorAll('td')[6]!.className).not.toContain('text-warning');
    dash.body = DASH;
    await act(async () => (q('dashReload') as HTMLButtonElement).click());
    await flush();
    expect(row(VR, 7)!.querySelectorAll('td')[6]!.className).not.toContain('text-warning');
  });

  it('a run whose books cannot be read shows its identity and a worded error, and the total is marked incomplete', async () => {
    const bad: DashboardRowDto = {
      id: 8, name: 'Broken VR', ticker: 'SOXL', status: 'active', shares: 0, close: null, closeDate: null, closeMark: null,
      stockCents: null, cashCents: 0, valueCents: 0, waiting: 0, error: 'books-unreadable', blocked: null,
    };
    dash.body = body([mrGroup, { ...vrGroup, incomplete: true, runs: [TQQQ_VR, bad] }, ibGroup]);
    await render();
    const tr = row(VR, 8)!;
    expect(tr.querySelector('a')?.getAttribute('href')).toBe('#/vr/8');
    expect(tr.querySelector('a')?.textContent).toBe('Broken VR');
    expect(cells(tr).slice(0, 3)).toEqual(['Broken VR', 'SOXL', 'Active']);
    expect(text('dashRowError-value-rebalancing-8')).toBe('The books of this run could not be read. It is not in the total.');
    expect(q('dashRowError-value-rebalancing-8')!.closest('td')!.getAttribute('colspan')).toBe('6');
    expect(text('dashUnreadable-value-rebalancing')).toBe('Incomplete: a run whose books could not be read is not counted.');
    expect(q('dashIncomplete-value-rebalancing')).toBeNull();
    expect(cells(row(VR, 7))[0]).toBe('TQQQ VR');
    expect(q('dashUnreadable-mean-reversion')).toBeNull();
  });

  it('says under "Active" why today\'s price blocks an IB run, and nothing of a run that cannot be read', async () => {
    const blocked: DashboardRowDto = { ...NVDA_IB, blocked: 'price-old-terms' };
    const bad: DashboardRowDto = { ...NVDA_IB, id: 302, blocked: 'split-jump', stockCents: null, cashCents: 0, valueCents: 0, shares: 0, error: 'books-unreadable' };
    dash.body = body([mrGroup, vrGroup, { ...ibFull, runs: [blocked, bad] }]);
    await render();
    expect(cells(row(IB, 301))[2]).toBe("ActiveNo orders yet for this day: today's price does not fit the split this run counts.");
    expect(cells(row(IB, 302))[2]).toBe('Active');
    expect(cells(row(MR, 1))[2]).toBe('Active');
  });

  it('says no split line for a paused run whose books cannot be read: whether a split is open is not known', async () => {
    const bad: DashboardRowDto = {
      id: 8, name: 'Broken VR', ticker: 'SOXL', status: 'paused', pauseCause: 'split', splitHold: null, shares: 0, close: null, closeDate: null,
      closeMark: null, stockCents: null, cashCents: 0, valueCents: 0, waiting: 0, error: 'books-unreadable', blocked: null,
    };
    dash.body = body([mrGroup, { ...vrGroup, incomplete: true, runs: [bad] }, ibGroup]);
    await render();
    expect(cells(row(VR, 8))[2]).toBe('Paused');
  });

  it('shows the closes hint with a closes date, and a warning note next to the date only when the closes are behind', async () => {
    await render();
    expect(text('dashClosesHint')).toBe(HINT);
    expect(q('dashClosesBehind')).toBeNull();
    expect(container.textContent).not.toContain(BEHIND);
    dash.body = body([mrGroup, vrGroup, ibGroup], '2026-11-25', true);
    await act(async () => (q('dashReload') as HTMLButtonElement).click());
    await flush();
    expect(text('dashClosesBehind')).toBe(BEHIND);
    expect(q('dashClosesBehind')!.getAttribute('role')).toBe('status');
    expect(q('dashClosesBehind')!.className).toContain('text-warning');
    expect(text('dashClosesOf')).toBe('closes of 2026-11-25');
    expect(text('dashClosesHint')).toBe(HINT);
  });

  it('without a closes date shows no date, no hint and no behind note', async () => {
    dash.body = body([{ ...mrGroup, totalCents: 0, runs: [] }, { ...vrGroup, totalCents: 0, runs: [] }, ibGroup], null);
    await render();
    expect(container.textContent).toContain('Dashboard');
    expect(q('dashClosesOf')).toBeNull();
    expect(q('dashClosesHint')).toBeNull();
    expect(q('dashClosesBehind')).toBeNull();
  });
});
