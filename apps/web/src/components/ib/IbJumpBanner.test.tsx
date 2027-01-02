// A run a price jump blocks and nothing paused: why no orders go out, "No split" in one press, and the split dialog filled in.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto } from '../../api.ib.types';
import { alertTextOrNull, byId, inputByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { ibPlan, IB_SPLIT_HOLD } from '../../testing/ib';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbJumpBanner } = await import('./IbJumpBanner');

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

const JUMP = { kind: 'jump', effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1, lastClose: '1000000', price: '500000' } as const;
const BLOCKED = ibPlan({ blocked: 'split-jump', orders: [], splitBlock: JUMP });
const TEXT =
  'No orders yet today (2026-12-08): prices moved like a stock split ($100.00 → $50.00), and the run is not paused for it. If it was a split, enter it. If it was not, answer "No split".';

describe('IbJumpBanner', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let notes: unknown[] = [];
  const correction: Route = { method: 'POST', url: '/api/ib/runs/5/corrections', status: 201, json: {} };
  const split: Route = { method: 'POST', url: '/api/ib/runs/5/splits', status: 201, json: {} };

  const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
  const click = async (text: string) => {
    const found = button(text);
    if (!found) throw new Error(`button [${text}] not found`);
    await act(async () => found.click());
    await h.flush();
  };
  const mount = async (plan: IbPlanDto, hold: typeof IB_SPLIT_HOLD | null = null, askAgainUntil?: string) => {
    await act(async () =>
      root.render(d(IbJumpBanner, { runId: 5, plan, hold, today: '2026-12-08', askAgainUntil, onChanged: async () => void (changed += 1), onNote: (n) => notes.push(n) })),
    );
    await h.flush();
  };

  beforeEach(() => {
    correction.status = 201;
    correction.json = { id: 1 };
    split.json = { id: 2, applied: true, replaced: null };
    changed = 0;
    notes = [];
    calls = installFetchStub([correction, split]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('says why no orders go out and offers both answers', async () => {
    await mount(BLOCKED);
    expect(byId('ibJumpText')!.textContent).toBe(TEXT);
    expect(button('No split')).toBeDefined();
    expect(button('Enter split ratio')).toBeDefined();
  });

  it('"No split" posts the answer for the day of the jump in one press and reads the run again', async () => {
    await mount(BLOCKED);
    await click('No split');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'none', effectiveOn: '2026-12-07' } }]);
    expect(changed).toBe(1);
    expect(alertTextOrNull()).toBeNull();
  });

  it('"Enter split ratio" opens the split dialog filled in with the jump day and the ratio', async () => {
    await mount(BLOCKED);
    await click('Enter split ratio');
    expect([inputByTestId('ibSplitNum').value, inputByTestId('ibSplitDen').value, inputByTestId('ibSplitDate').value]).toEqual(['2', '1', '2026-12-07']);
    await click('Save');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/splits', body: { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 } }]);
    expect(changed).toBe(1);
    expect(byId('ibSplitNum')).toBeNull();
  });

  it('a refused press reads the run again and says why, also once the block is gone', async () => {
    correction.status = 422;
    correction.json = { error: 'ib-no-split-hold' };
    await mount(BLOCKED);
    await click('No split');
    expect(changed).toBe(1);
    expect(alertTextOrNull()).toBe('This run is not waiting for an answer about a split.');
    await mount(ibPlan());
    expect(byId('ibJumpBanner')).toBeNull();
    expect(alertTextOrNull()).toBe('This run is not waiting for an answer about a split.');
    await mount(ibPlan({ blocked: 'split-jump', orders: [], splitBlock: { ...JUMP, effectiveOn: '2026-12-08' } }));
    expect(alertTextOrNull()).toBeNull();
  });

  it.each([
    ['while a later pass asks again', '15:00', 'The app asks for the price again at each pass until 15:00 New York and sends the orders if it then fits; after that, place them by hand.'],
    ['at or after the last pass', undefined, 'No later pass asks for the price today: if the split is right, place today\'s orders by hand.'],
  ])('says why a price from before a counted split sends nothing, %s, with no button', async (_name, until, next) => {
    const block = { ...JUMP, kind: 'price-old-terms' } as const;
    await mount(ibPlan({ blocked: 'price-old-terms', orders: [], splitBlock: { ...block, lastClose: '500000', price: '1000000' } }), null, until);
    expect(byId('ibOldPriceText')!.textContent).toBe(
      `No orders yet today (2026-12-08): the price of today ($100.00) does not fit the split this run counts (last close $50.00). ${next} If the split is wrong, answer "No split" (if you already answered the split, first take that answer back under Corrections).`,
    );
    expect(container.querySelectorAll('button').length).toBe(0);
  });

  it.each([
    ['a plan with no block', ibPlan(), null],
    ['a paused run', ibPlan({ blocked: 'paused', orders: [], splitBlock: JUMP }), null],
    ['a run whose open split has its own banner', BLOCKED, IB_SPLIT_HOLD],
  ])('shows nothing for %s', async (_name, plan, hold) => {
    await mount(plan, hold);
    expect(container.textContent).toBe('');
  });
});
