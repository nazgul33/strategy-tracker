// The run page shows the merge banner while the plan is blocked by an owner's split and a provider's a few days off, and reads the run again after an answer.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { IB_DETAIL, ibPlan } from '../testing/ib';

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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const MERGE = { kind: 'merge', ownerOn: '2026-12-08', providerOn: '2026-12-10', ratioNum: 2, ratioDen: 1 } as const;
const BLOCKED = { ...IB_DETAIL, plan: ibPlan({ blocked: 'split-merge', orders: [], explain: [], starPrice: null, starPpm: null, ref: null, splitBlock: MERGE }) };

describe('IbRunPage: the same split twice', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let detail: unknown;
  let detailGets: number;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const click = async (text: string) => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === text);
    if (!btn) throw new Error(`button [${text}] not found`);
    await act(async () => btn.click());
    await flush();
  };

  beforeEach(async () => {
    detail = BLOCKED;
    detailGets = 0;
    calls = installFetchStub([
      { method: 'POST', url: '/splits/2026-12-08/merge', status: 204, json: {} },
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
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the banner for a merge block; an answer posts, reads the run again and the banner goes with the block', async () => {
    expect(byId('ibSplitMergeBanner')).not.toBeNull();
    const before = detailGets;
    detail = { ...IB_DETAIL };
    await click('Same split: use 2026-12-10');
    await click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/splits/2026-12-08/merge', body: { action: 'merge' } }]);
    expect(detailGets).toBeGreaterThan(before);
    expect(byId('ibSplitMergeBanner')).toBeNull();
  });
});
