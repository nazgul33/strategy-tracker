// The run page shows the jump banner while a price jump blocks a run nothing paused, and reads the run again after "No split".
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { buttonByText, byId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { IB_DETAIL, IB_RUN, IB_SPLIT_HOLD, ibPlan } from '../testing/ib';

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

const JUMP = { kind: 'jump', effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1, lastClose: '1000000', price: '500000' } as const;
const NO_ORDERS = { orders: [], explain: [], starPrice: null, starPpm: null, ref: null, splitBlock: JUMP };
const BLOCKED = { ...IB_DETAIL, plan: ibPlan({ ...NO_ORDERS, blocked: 'split-jump' }) };
const PAUSED = {
  ...IB_DETAIL,
  run: { ...IB_RUN, status: 'paused', pauseCause: 'split' },
  splitHold: IB_SPLIT_HOLD,
  plan: ibPlan({ ...NO_ORDERS, blocked: 'paused' }),
};

describe('IbRunPage: a price jump', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let detail: unknown;
  let detailGets: number;

  const mount = async (first: unknown) => {
    detail = first;
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  };

  beforeEach(() => {
    detailGets = 0;
    calls = installFetchStub([
      { method: 'POST', url: '/corrections', status: 201, json: { id: 1, today: { kind: 'sent', same: false } } },
      { url: '/corrections', json: [] },
      { url: '/notifications', json: [] },
      { url: '/cycles', json: [] },
      { url: '/fills', json: [] },
      {
        url: '/api/ib/runs/5',
        get json() {
          detailGets += 1;
          return detail;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the banner for a blocked run that is not paused; "No split" posts, reads the run again and the banner goes', async () => {
    await mount(BLOCKED);
    expect(byId('ibJumpBanner')).not.toBeNull();
    const before = detailGets;
    detail = IB_DETAIL;
    await act(async () => buttonByText('No split').click());
    await flush();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'none', effectiveOn: '2026-12-07' } }]);
    expect(detailGets).toBeGreaterThan(before);
    expect(byId('ibJumpBanner')).toBeNull();
    expect(byId('todayAnswerNote')!.textContent).toBe('New orders for today have been sent.');
  });

  it('shows a paused run the split banner and not this one', async () => {
    await mount(PAUSED);
    expect(byId('ibHoldBanner')).not.toBeNull();
    expect(byId('ibJumpBanner')).toBeNull();
  });

  it('shows nothing for a run with no block', async () => {
    await mount(IB_DETAIL);
    expect(byId('ibJumpBanner')).toBeNull();
  });
});
