// IbRunPage: the Pending tab (its place, its label with the count, the address that opens it), the assumed-days banner
// and the reload that follows a settle.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { IB_ASSUMED_SPLIT, IB_DETAIL, ibPlan } from '../testing/ib';
import type { IbRunDetailDto } from '../api.ib.types';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_SETTLE_RESULT, ibAssumedDetail } from '../testing/ibAssumed';
import { ibViewOf } from '../testing/ibPending';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

let detail: unknown = IB_DETAIL;
let detailGets = 0;

const post = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [], resent: false } as unknown };

// The settle routes first: the stub matches by substring, and the run detail's address is the start of theirs.
const routes = () => [
  post,
  put,
  { url: '/notifications', json: [] },
  { url: '/cycles', json: [] },
  // The Pending tab's view: the assumed days of the run as the server reads it now.
  {
    url: '/pending/view',
    get json() {
      return ibViewOf((detail as IbRunDetailDto).plan.assumedDays);
    },
  },
  { url: '/pending', json: [] },
  { url: '/fills', json: [] },
  { url: '/corrections', json: [] },
  {
    url: '/api/ib/runs/5',
    get json() {
      detailGets += 1;
      return detail;
    },
  },
];

const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
const tabLabels = () => [...document.querySelectorAll('[data-testid^="ibTab-"]')].map((b) => b.textContent);
const dayIds = () => [...document.querySelectorAll('[data-testid^="ibReviewGroup-"]')].map((e) => e.getAttribute('data-testid'));

describe('IbRunPage Pending tab', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const render = async (props: { initialTab?: 'pending' } = {}) => {
    await act(async () => root.render(d(IbRunPage, { id: 5, ...props })));
    await h.flush();
  };

  beforeEach(() => {
    detail = IB_DETAIL;
    detailGets = 0;
    Object.assign(post, { status: 200, json: IB_SETTLE_RESULT });
    Object.assign(put, { status: 201, json: { ids: [], resent: false } });
    calls = installFetchStub(routes());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists the tabs in order, the Pending one without a count when no day is open', async () => {
    await render();
    expect(tabLabels()).toEqual(['Fills', 'Pending', 'Corrections', 'Cycles', 'Alerts']);
    expect(byId('ibAssumedBanner')).toBeNull();
  });

  it('shows the number of open days on the Pending tab', async () => {
    detail = ibAssumedDetail();
    await render();
    expect(tabLabels()).toEqual(['Fills', 'Pending 2', 'Corrections', 'Cycles', 'Alerts']);
  });

  it('counts the open days and the waiting screenshot fills together on the Pending tab', async () => {
    detail = ibAssumedDetail(undefined, { waitingCount: 3 });
    await render();
    expect(tabLabels()[1]).toBe('Pending 5');
    detail = { ...IB_DETAIL, waitingCount: 3 };
    await h.clickId('ibTab-fills');
    expect(tabLabels()[1]).toBe('Pending 3');
  });

  it('shows the waiting banner while screenshot fills wait, worded for one and for many, and not at 0', async () => {
    detail = { ...IB_DETAIL, waitingCount: 3 };
    await render();
    expect(byId('ibWaitingBanner')!.querySelector('p')!.textContent).toBe('3 screenshot fills are waiting to be confirmed.');
    expect(byId('ibAssumedBanner')).toBeNull();

    detail = { ...IB_DETAIL, waitingCount: 1 };
    await h.clickId('ibTab-fills');
    expect(byId('ibWaitingBanner')!.querySelector('p')!.textContent).toBe('1 screenshot fill is waiting to be confirmed.');

    detail = IB_DETAIL;
    await h.clickId('ibTab-fills');
    expect(byId('ibWaitingBanner')).toBeNull();
  });

  it('puts the waiting banner under the assumed-days banner, each with its own count, and its button opens the Pending tab', async () => {
    detail = ibAssumedDetail(undefined, { waitingCount: 4 });
    await render();
    const assumed = byId('ibAssumedBanner')!;
    expect(assumed.querySelector('p')!.textContent).toBe('2 days are waiting to be settled.');
    expect(assumed.nextElementSibling).toBe(byId('ibWaitingBanner'));
    expect(byId('ibWaitingBanner')!.querySelector('p')!.textContent).toBe('4 screenshot fills are waiting to be confirmed.');
    expect(byId('ibPendingPanel')).toBeNull();

    await h.click('Open Pending', byId('ibWaitingBanner')!);
    expect(byId('ibPendingPanel')).not.toBeNull();
    expect(byId('ibTab-pending')!.className).toContain('bg-primary');
  });

  it('opens on Fills by default and on the Pending tab when the address asks for it', async () => {
    await render();
    expect(byId('ibFillsPanel')).not.toBeNull();
    expect(byId('ibPendingPanel')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);

    await render({ initialTab: 'pending' });
    expect(byId('ibPendingPanel')!.getAttribute('data-run-id')).toBe('5');
    expect(byId('ibFillsPanel')).toBeNull();
    expect(byId('ibTab-pending')!.className).toContain('bg-primary');
    expect(byId('ibTab-fills')!.className).not.toContain('bg-primary');
    expect(container.textContent).toContain('Nothing is waiting for review.');
  });

  it('clicking the Pending tab shows the days of the detail and re-reads it', async () => {
    detail = ibAssumedDetail();
    await render();
    const before = detailGets;
    await h.clickId('ibTab-pending');
    expect(dayIds()).toEqual(['ibReviewGroup-5-2026-12-07', 'ibReviewGroup-5-2026-12-08', 'ibReviewGroup-5-2026-12-09']);
    expect(detailGets).toBe(before + 1);
  });

  it('shows the banner with the count while a day is open, above the summary, and its button opens the Pending tab', async () => {
    detail = ibAssumedDetail();
    await render();
    const banner = byId('ibAssumedBanner')!;
    expect(banner.querySelector('p')!.textContent).toBe('2 days are waiting to be settled.');
    expect(banner.nextElementSibling!.contains(byId('ibSummary'))).toBe(true);
    expect(byId('ibPendingPanel')).toBeNull();

    await h.click('Open Pending', banner);
    expect(byId('ibPendingPanel')).not.toBeNull();
    expect(byId('ibFillsPanel')).toBeNull();
    expect(byId('ibTab-pending')!.className).toContain('bg-primary');
    expect(byId('ibAssumedBanner')).not.toBeNull();
  });

  it('words the banner for one day, and puts it under the assumed-split banner', async () => {
    detail = ibAssumedDetail([IB_DAY_FILLED], { plan: ibPlan({ assumedDays: [IB_DAY_FILLED], assumedSplits: [IB_ASSUMED_SPLIT] }) });
    await render();
    expect(byId('ibAssumedBanner')!.querySelector('p')!.textContent).toBe('1 day is waiting to be settled.');
    expect(byId('ibSplitBanner')!.nextElementSibling).toBe(byId('ibAssumedBanner'));
  });

  it('a day that is listed but not open counts neither on the tab nor in the banner', async () => {
    detail = ibAssumedDetail(undefined, { pendingCount: 0 });
    await render({ initialTab: 'pending' });
    expect(tabLabels()[1]).toBe('Pending');
    expect(byId('ibAssumedBanner')).toBeNull();
    expect(dayIds()).toHaveLength(3);
  });

  it('"Filled as assumed" re-reads the detail: the days, the tab and the banner follow, and the result stays', async () => {
    detail = ibAssumedDetail();
    await render({ initialTab: 'pending' });
    expect(byId('ibFilledAsAssumed')!.textContent).toBe('Filled as assumed (2 days)');
    const before = detailGets;

    detail = ibAssumedDetail([IB_DAY_NO_CLOSE]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/assumed', body: { through: '2026-12-09' } }]);
    expect(detailGets).toBe(before + 1);
    expect(dayIds()).toEqual(['ibReviewGroup-5-2026-12-08']);
    expect(tabLabels()[1]).toBe('Pending 1');
    expect(byId('ibAssumedBanner')!.querySelector('p')!.textContent).toBe('1 day is waiting to be settled.');
    expect(byId('ibAssumedResult')!.textContent).toContain('Booked: 2026-12-07 (2 fills), 2026-12-09 (nothing filled).');
  });

  it('"Edit and book" books the day with the cycle\'s fee rate and re-reads the detail', async () => {
    detail = ibAssumedDetail(undefined, { cycle: { ...IB_DETAIL.cycle, costPpm: 1_000 } });
    await render({ initialTab: 'pending' });
    const before = detailGets;

    await h.clickId('ibEditAndBook-2026-12-07');
    await h.click('Add a fill');
    await h.type('ibAssumedShares-2', '2');
    await h.type('ibAssumedPrice-2', '55.55');
    expect(h.value('ibAssumedFee-2')).toBe('0.11');
    detail = ibAssumedDetail([IB_DAY_NO_CLOSE]);
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/assumed/2026-12-07');
    expect(h.dialogOpen()).toBe(false);
    expect(detailGets).toBe(before + 1);
    expect(dayIds()).toEqual(['ibReviewGroup-5-2026-12-08']);
    expect(tabLabels()[1]).toBe('Pending 1');
  });

  it('a settle that fails in doubt re-reads the detail, by the button and by the dialog; a refusal does not', async () => {
    detail = ibAssumedDetail();
    await render({ initialTab: 'pending' });
    const before = detailGets;

    Object.assign(post, { status: 500, json: {} });
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    expect(detailGets).toBe(before + 1);
    Object.assign(post, { status: 422, json: { error: 'ib-settle-flagged-first' } });
    await h.click('Confirm');
    expect(detailGets).toBe(before + 1);
    await h.click('Cancel');

    Object.assign(put, { status: 500, json: {} });
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(detailGets).toBe(before + 2);
    expect(h.dialogOpen()).toBe(true);
    Object.assign(put, { status: 422, json: { error: 'ib-settle-first' } });
    await h.submit();
    expect(detailGets).toBe(before + 2);
    expect(calls).toHaveLength(4);
  });

  it('"Open Pending" on the Pending tab keeps the panel as it is: the result note stays and nothing is re-read', async () => {
    detail = ibAssumedDetail();
    await render({ initialTab: 'pending' });
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
    const panel = byId('ibPendingPanel');
    const before = detailGets;

    await h.click('Open Pending', byId('ibAssumedBanner')!);
    expect(byId('ibPendingPanel')).toBe(panel);
    expect(byId('ibAssumedResult')!.textContent).toContain('Booked: 2026-12-07 (2 fills)');
    expect(detailGets).toBe(before);
    expect(byId('ibTab-pending')!.className).toContain('bg-primary');
  });
});
