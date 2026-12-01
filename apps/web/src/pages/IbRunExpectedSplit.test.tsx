// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExpectedSplitDto } from '../api.ib.types';
import { inputByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { IB_DETAIL, ibPlan, ibRunDetail } from '../testing/ib';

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

const EXPECTED: IbExpectedSplitDto = { entryId: 7, effectiveOn: '2026-12-07', numerator: 2, denominator: 1, ratioText: '2 : 1' };
const BLOCKED = {
  ...IB_DETAIL,
  plan: ibPlan({ blocked: 'split-expected', orders: [], explain: [], starPrice: null, starPpm: null, ref: null, expectedSplit: EXPECTED }),
};

describe('IbRunPage: a split the calendar lists', () => {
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
  const render = async () => {
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await flush();
  };

  beforeEach(() => {
    detail = BLOCKED;
    detailGets = 0;
    calls = installFetchStub([
      { method: 'POST', url: '/api/split-calendar/7/decision', json: { ok: true } },
      { method: 'POST', url: '/api/ib/runs/5/splits', status: 201, json: { id: 1, applied: true } },
      { method: 'POST', url: '/api/ib/runs/5/corrections', status: 201, json: { id: 9 } },
      { url: '/corrections', json: [] },
      { url: '/notifications', json: [] },
      { url: '/cycles', json: [] },
      { url: '/fills', json: [] },
      { url: '/log', json: { entries: [], nextBefore: null } },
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

  it('shows the banner above the orders, which say that the plan is blocked by the split', async () => {
    await render();
    const banner = byId('ibExpectedSplitBanner')!;
    expect(banner.textContent).toContain('The split calendar lists 2-for-1 for 2026-12-07 and the price provider has not reported it.');
    expect(banner.compareDocumentPosition(byId('ibOrdersPanel')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(byId('ibBlocked')!.textContent).toBe(
      'No orders for this day: the split calendar lists a split that the price provider has not reported yet. The orders go out by themselves once it does.',
    );
  });

  it('shows no banner for a run that is not blocked by a split', async () => {
    detail = IB_DETAIL;
    await render();
    expect(byId('ibExpectedSplitBanner')).toBeNull();
  });

  it('dismissing the entry posts the decision and reads the run again; the banner goes when the run is no longer blocked', async () => {
    await render();
    expect(detailGets).toBe(1);
    detail = IB_DETAIL;
    await click('The calendar is wrong: dismiss');
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([['POST', '/api/split-calendar/7/decision', { action: 'dismiss' }]]);
    expect(detailGets).toBe(2);
    expect(byId('ibExpectedSplitBanner')).toBeNull();
  });

  it('entering the split opens the dialog filled in, posts it and reads the run again', async () => {
    await render();
    await click('Enter the split');
    expect([inputByTestId('ibSplitDate').value, inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value]).toEqual(['2026-12-07', '2', '1']);
    detail = IB_DETAIL;
    await click('Save');
    expect(calls.map((c) => [c.url, c.body])).toEqual([['/api/ib/runs/5/splits', { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 }]]);
    expect(detailGets).toBe(2);
    expect(byId('ibExpectedSplitBanner')).toBeNull();
  });

  it('fixing shares and price opens the dialog dated the entry\'s day, posts it and reads the run again', async () => {
    await render();
    await click('Fix shares and price');
    expect(inputByTestId('ibManualDate').value).toBe('2026-12-07');
    expect(detailGets).toBe(1);
    await act(async () => {
      const set = (id: string, v: string) => {
        const el = inputByTestId(id);
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set('ibManualShares', '16');
      set('ibManualAvg', '30.43');
    });
    await click('Save');
    expect(calls.map((c) => [c.url, c.body])).toEqual([
      ['/api/ib/runs/5/corrections', { kind: 'manual', effectiveOn: '2026-12-07', shares: 16, avgPrice: '30.43' }],
    ]);
    expect(detailGets).toBe(2);
  });

  it('the Corrections tab\'s "enter a split" opens filled in the same way while the split is expected', async () => {
    await render();
    await click('Corrections');
    await act(async () => (byId('ibCorrSplit') as HTMLButtonElement).click());
    await flush();
    expect([inputByTestId('ibSplitDate').value, inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value]).toEqual(['2026-12-07', '2', '1']);
  });

  it('and opens empty and dated today when none is expected', async () => {
    detail = IB_DETAIL;
    await render();
    await click('Corrections');
    await act(async () => (byId('ibCorrSplit') as HTMLButtonElement).click());
    await flush();
    expect([inputByTestId('ibSplitDate').value, inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value]).toEqual(['2026-12-08', '', '']);
  });

  it.each([['paused'], ['closed']] as const)('a %s run that carries an expected split shows no banner: no orders go out for it, whatever the provider reports', async (status) => {
    detail = ibRunDetail({ status }, {
      plan: ibPlan({ blocked: status === 'paused' ? 'paused' : null, orders: [], explain: [], expectedSplit: EXPECTED }),
    });
    await render();
    expect(byId('ibExpectedSplitBanner')).toBeNull();
    expect(document.body.textContent).not.toContain('The split calendar lists');
  });

  it('a plan that is blocked for another reason shows no banner either', async () => {
    detail = { ...IB_DETAIL, plan: ibPlan({ blocked: 'no-close', orders: [], explain: [], expectedSplit: EXPECTED }) };
    await render();
    expect(byId('ibExpectedSplitBanner')).toBeNull();
  });

  it('the Corrections tab of a paused run opens "enter a split" empty and dated today', async () => {
    detail = ibRunDetail({ status: 'paused' }, { plan: ibPlan({ blocked: 'paused', orders: [], explain: [], expectedSplit: EXPECTED }) });
    await render();
    await click('Corrections');
    await act(async () => (byId('ibCorrSplit') as HTMLButtonElement).click());
    await flush();
    expect([inputByTestId('ibSplitDate').value, inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value]).toEqual(['2026-12-08', '', '']);
  });
});
