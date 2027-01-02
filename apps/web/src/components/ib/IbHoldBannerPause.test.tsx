// The IB banner of a split pause: what a recorded, pending, due or jumped split offers, and a record after "no split".
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDto } from '../../api.ib.types';
import type { OpenSplitDto } from '../../api.splitpause.types';
import type { SplitNote } from '../TodayAnswerNote';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { IB_DETAIL, IB_RUN, IB_SPLIT_HOLD } from '../../testing/ib';
import { openSplit, TODAY_SENT } from '../../testing/splitPause';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbHoldBanner } = await import('./IbHoldBanner');

const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const HELD: IbRunDto = { ...IB_RUN, status: 'paused', pauseCause: 'split' };
const BOOKS = { ...IB_DETAIL.books, shares: 60 };
const DENIED: OpenSplitDto = openSplit({ found: 'recorded' });
const REFUSED_COUNT =
  'The cycle has ended since, so the "no split" cannot be removed. Enter today\'s shares and average by hand on the run page.';

describe('IbHoldBanner on a split pause', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let notes: SplitNote[];
  let resumed: number;
  let changed: number;
  let correction: Route;
  let count: Route;
  let confirm: Route;

  const mount = async (hold: OpenSplitDto, run: IbRunDto = HELD) => {
    await act(async () => root.render(null));
    await act(async () =>
      root.render(
        React.createElement(IbHoldBanner, {
          run, hold, books: BOOKS, today: '2026-12-09',
          onChanged: async () => void (changed += 1),
          onNote: (n: SplitNote) => void notes.push(n),
          onResume: async () => void (resumed += 1),
        }),
      ),
    );
    await h.flush();
  };
  const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent;
  const buttons = () => [...document.querySelectorAll('[data-testid="ibHoldBanner"] button')].map((b) => b.textContent);

  beforeEach(() => {
    notes = [];
    resumed = 0;
    changed = 0;
    correction = { method: 'POST', url: '/api/ib/runs/5/corrections', status: 201, json: { id: 9, today: TODAY_SENT } };
    count = { method: 'POST', url: '/api/ib/runs/5/split-count', json: { shares: 60 } };
    confirm = { method: 'POST', url: '/api/ib/runs/5/split-confirm-none', json: { ok: true, today: TODAY_SENT } };
    calls = installFetchStub([correction, count, confirm]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('IB, recorded: the count and Resume; pending, due, jump: enter or "no split"', async () => {
    await mount(openSplit({ found: 'recorded', question: false }));
    expect(text('splitPauseLine')).toBe('Paused: split 2 for 1, check the count and resume');
    expect(text('ibHoldText')).toBe('The provider records a split of SOXL, 2 for 1, on 2026-12-08.');
    expect(text('ibHoldCounts')).toBe('The run counts 60 shares now. Compare with the broker, then resume.');
    expect(buttons()).toEqual(['Resume']);
    await h.click('Resume');
    expect(resumed).toBe(1);

    for (const hold of [openSplit({ found: 'pending' }), openSplit({ found: 'due' }), IB_SPLIT_HOLD]) {
      await mount(hold);
      expect(text('ibHoldAsk')).toBe('Enter the split, or answer "no split".');
      expect(text('ibHoldCounts')).toBeUndefined();
      expect(buttons()).toEqual(['Enter split ratio', 'Fix shares and price', 'No split']);
    }
  });

  it('a removed split: what the run counts now, and Resume; none for a run that is not paused', async () => {
    await mount(openSplit({ found: 'removed', question: false }));
    expect(text('ibHoldText')).toBe('The split of 2026-12-08 that you entered on another run was removed. This run counted it. Check the count, then resume.');
    expect(text('ibHoldCounts')).toBe('The run counts 60 shares now.');
    expect(buttons()).toEqual(['Resume']);
    await mount(openSplit({ found: 'removed', question: false }), IB_RUN);
    expect(buttons()).toEqual([]);
  });

  it('"No split" hands on what became of today\'s orders', async () => {
    await mount(openSplit());
    await h.click('No split');
    await h.click('Confirm');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/corrections', body: { kind: 'none', effectiveOn: '2026-12-08' } }]);
    expect(notes).toEqual([{ today: TODAY_SENT }]);
    expect(changed).toBe(1);
  });

  it('IB, recorded after "no split": the two buttons; a refused count shows the way by hand', async () => {
    await mount(DENIED);
    expect(text('ibHoldAfterNone')).toBe('The provider now records this split. Your "no split" still stands: the run counts 60 shares.');
    expect(buttons()).toEqual(['Count the split', 'No split, I am sure']);
    count.status = 409;
    count.json = { error: 'ib-cycle-closed' };
    await h.click('Count the split');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(REFUSED_COUNT);
    expect(buttons()).toEqual(['Count the split', 'No split, I am sure', 'Fix shares and price']);
    await h.click('Fix shares and price');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(notes).toEqual([]);
  });

  it('a count says the new count', async () => {
    await mount(DENIED);
    await h.click('Count the split');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/split-count', body: { effectiveOn: '2026-12-08' } }]);
    expect(notes).toEqual([{ key: 'splitPause.counted', params: { shares: 60 } }]);
    expect(changed).toBe(1);
  });

  it('"No split, I am sure" confirms, and a run that counts the split already says so', async () => {
    await mount(DENIED);
    await h.click('No split, I am sure');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/split-confirm-none', body: { effectiveOn: '2026-12-08' } }]);
    expect(notes).toEqual([{ today: TODAY_SENT }]);
    confirm.status = 409;
    confirm.json = { error: 'split-counted', shares: 60 };
    await h.click('No split, I am sure');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('The run already counts this split: 60 shares. Check the count and resume.');
    confirm.json = { error: 'split-unanswered', split: openSplit({ effectiveOn: '2026-12-09' }) };
    await h.click('No split, I am sure');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('SOXL split on 2026-12-09 is not answered. Answer it on this page first.');
    // the run moved on: the page reads it again after a refusal
    expect(changed).toBe(3);
  });

  it('a second denied split after "No split, I am sure" is news, not a failure', async () => {
    await mount(DENIED);
    confirm.status = 409;
    confirm.json = { error: 'split-unanswered', split: openSplit({ effectiveOn: '2026-12-09', found: 'recorded', numerator: 3 }) };
    await h.click('No split, I am sure');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(notes).toEqual([{ key: 'splitPause.oneMore', params: { ticker: 'SOXL', num: 3, den: 1, day: '2026-12-09' }, openOn: '2026-12-09' }]);
    expect(changed).toBe(1);
  });

  it('both presses carry the day of the split shown, and a refusal of a stale one reads the page again', async () => {
    await mount(openSplit({ found: 'recorded', effectiveOn: '2026-12-09' }));
    count.status = 409;
    count.json = { error: 'split-not-held' };
    await h.click('Count the split');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('The run is no longer held for that split.');
    await h.click('No split, I am sure');
    expect(calls.map((c) => c.body)).toEqual([{ effectiveOn: '2026-12-09' }, { effectiveOn: '2026-12-09' }]);
    expect(changed).toBe(2);
  });

  it('a refused count is not said about another split', async () => {
    const rerender = (hold: OpenSplitDto) => act(async () =>
      root.render(React.createElement(IbHoldBanner, { run: HELD, hold, books: BOOKS, today: '2026-12-09', onChanged: async () => {} })));
    const alert = () => document.querySelector('[role="alert"]');
    count.status = 409;
    count.json = { error: 'ib-cycle-closed' };
    // a later denied split
    await rerender(DENIED);
    await h.click('Count the split');
    expect(alert()).not.toBeNull();
    await rerender(openSplit({ found: 'recorded', effectiveOn: '2026-12-09' }));
    expect(alert()).toBeNull();
    expect(buttons()).toEqual(['Count the split', 'No split, I am sure']);
    // the same day with nothing left to deny
    await h.click('Count the split');
    await rerender(openSplit({ found: 'recorded', effectiveOn: '2026-12-09', question: false }));
    expect(alert()).toBeNull();
  });
});
