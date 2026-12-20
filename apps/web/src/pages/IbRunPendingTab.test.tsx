// IbRunPage: what the Pending tab changes on the page around it (the not-counted-yet line shown once, where "Open Pending" lands).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_DETAIL, ibPlan } from '../testing/ib';
import type { IbRunDetailDto } from '../api.ib.types';
import { ibAssumedDetail } from '../testing/ibAssumed';
import { ibViewOf } from '../testing/ibPending';
import { installScrollShim, restoreScrollShim } from '../testing/scrollShim';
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
let viewGets = 0;

const routes = () => [
  { method: 'PATCH' as const, url: '/api/ib/runs/5', json: {} },
  { url: '/notifications', json: [] },
  { url: '/cycles', json: [] },
  {
    url: '/pending/view',
    get json() {
      viewGets += 1;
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

// Which elements were scrolled into view, and the spy that saw the calls.
const watchScroll = () => {
  const scrolled: Element[] = [];
  const spy = spyOn(window.Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    scrolled.push(this);
  });
  return { scrolled, spy };
};

describe('IbRunPage Pending tab and the page around it', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (props: { initialTab?: 'pending' } = {}) => {
    await act(async () => root.render(d(IbRunPage, { id: 5, ...props })));
    await h.flush();
  };

  beforeEach(() => {
    detail = IB_DETAIL;
    detailGets = 0;
    viewGets = 0;
    installScrollShim();
    installFetchStub(routes());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    restoreScrollShim();
  });

  it('shows the not-counted-yet line once: in the Orders panel, and on the Pending tab only there', async () => {
    detail = { ...IB_DETAIL, plan: ibPlan({ notCountedYet: '2026-12-09' }) };
    await render();
    const lines = () => [...document.querySelectorAll('[data-testid="ibNotCountedYet"]')];
    expect(lines()).toHaveLength(1);
    expect(byId('ibOrdersPanel')!.contains(lines()[0]!)).toBe(true);

    await h.clickId('ibTab-pending');
    expect(lines()).toHaveLength(1);
    expect(byId('ibPendingPanel')!.contains(lines()[0]!)).toBe(true);

    await h.clickId('ibTab-fills');
    expect(lines()).toHaveLength(1);
    expect(byId('ibOrdersPanel')!.contains(lines()[0]!)).toBe(true);
  });

  it('"Open Pending" opens the tab, scrolls it to the top of the view, under the page header, and focuses it', async () => {
    const { scrolled, spy } = watchScroll();
    try {
      detail = ibAssumedDetail();
      await render();
      await h.click('Open Pending', byId('ibAssumedBanner')!);
      expect(byId('ibPendingPanel')).not.toBeNull();
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0]).toBe(byId('ibTab-pending')!);
      expect(spy).toHaveBeenCalledWith({ block: 'start' });
      expect(byId('ibTab-pending')!.className).toContain('scroll-mt-28');
      expect(document.activeElement).toBe(byId('ibTab-pending'));
    } finally {
      spy.mockRestore();
    }
  });

  it('"Open Pending" on the open Pending tab scrolls and focuses again, and keeps the same panel', async () => {
    const { scrolled, spy } = watchScroll();
    try {
      detail = ibAssumedDetail();
      await render({ initialTab: 'pending' });
      const panel = byId('ibPendingPanel');
      await h.click('Open Pending', byId('ibAssumedBanner')!);
      expect(byId('ibPendingPanel')).toBe(panel);
      expect(scrolled).toHaveLength(1);
      expect(document.activeElement).toBe(byId('ibTab-pending'));
    } finally {
      spy.mockRestore();
    }
  });

  it('a pause on a tab opened by its address reads the view again once and keeps the panel', async () => {
    await render({ initialTab: 'pending' });
    const panel = byId('ibPendingPanel');
    expect(viewGets).toBe(1);
    const runGets = detailGets;
    await h.click('Pause');
    expect(detailGets).toBe(runGets + 1);
    expect(viewGets).toBe(2);
    expect(byId('ibPendingPanel')).toBe(panel);
  });
});
