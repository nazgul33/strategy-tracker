// IbRunPage: what the Pending tab changes on the page around it (the not-counted-yet line shown once, where "Open Pending" lands).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_DETAIL, ibPlan } from '../testing/ib';
import type { IbRunDetailDto } from '../api.ib.types';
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

const routes = () => [
  { url: '/notifications', json: [] },
  { url: '/cycles', json: [] },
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
});
