// IB run page while a split pauses the run: one Resume and one primary button, the orders to cancel, and what is shown while the run is
// read again or after that read failed.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../api.ib.types';
import { alertText, buttonByText, byId } from '../testing/dom';
import { failGets, holdGets, installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { IB_ASSUMED_SPLIT, IB_DETAIL, IB_RUN, IB_SPLIT_HOLD, ibDayCancel, ibPlan, ibRunDetail } from '../testing/ib';
import { ibFixed } from '../testing/ibOrdersPanel';
import { CANCEL_LINES, openSplit, TODAY_SENT } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const PAUSED_PLAN = ibPlan({ blocked: 'paused', kind: 'held', orders: [], explain: [], assumedSplits: [IB_ASSUMED_SPLIT] });
const VOID = ibFixed({ cancelled: { cause: 'split', splitOn: '2026-12-08' } });
/** Paused by a recorded split that is assumed: nothing to answer on the banner, Resume goes on. */
const CHECK = ibRunDetail(
  { status: 'paused', pauseCause: 'split' },
  { splitHold: openSplit({ found: 'recorded', question: false }), plan: PAUSED_PLAN, fixed: VOID, sent: 'none', dayCancel: ibDayCancel() },
);
const NOTHING_OPEN: IbRunDetailDto = { ...CHECK, splitHold: null, plan: ibPlan({ blocked: 'paused', kind: 'held', orders: [], explain: [] }) };
const ASKED: IbRunDetailDto = { ...CHECK, splitHold: IB_SPLIT_HOLD };
/** After a Resume that fixed a new list. */
const RESUMED = ibRunDetail({}, { plan: ibPlan({ assumedSplits: [IB_ASSUMED_SPLIT] }), fixed: ibFixed(), dayCancel: ibDayCancel({ replacesAt: '04:30' }) });

let detail: IbRunDetailDto = CHECK;
const patch = { method: 'PATCH' as const, url: '/api/ib/runs/5', status: 200, json: {} as unknown };
const count = { method: 'POST' as const, url: '/split-count', status: 200, json: {} as unknown };

describe('IbRunPage on a split pause', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const render = async () => {
    await act(async () => root.render(React.createElement(IbRunPage, { id: 5 })));
    await flush();
  };
  const click = async (button: HTMLElement) => {
    await act(async () => button.click());
    await flush();
  };
  const named = (label: string) => [...container.querySelectorAll('button')].filter((b) => b.textContent === label);
  // the Fills tab's "Add fill" is primary on every run page
  const primaries = () => [...container.querySelectorAll('button')].filter((b) => b.className.includes('bg-primary ') && !b.dataset.testid?.startsWith('ibTab') && b.dataset.testid !== 'ibAddFill').map((b) => b.textContent);
  const page = () => container.textContent!;
  const text = (id: string) => byId(id)?.textContent ?? null;
  const cancelLines = () => [...container.querySelectorAll('[data-testid="cancelOrders"] li')].map((li) => li.textContent);

  beforeEach(() => {
    detail = CHECK;
    patch.status = 200;
    patch.json = { ok: true, today: TODAY_SENT };
    calls = installFetchStub([
      patch,
      count,
      { method: 'POST', url: '/corrections', status: 201, json: { id: 9, today: TODAY_SENT } },
      { url: '/cycles', json: [] },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { url: '/corrections', json: [] },
      {
        url: '/api/ib/runs/5',
        get json() {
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

  it('a tab press reads the run behind the banner, which stays while that read is slow or fails', async () => {
    await render();
    const release = holdGets('/api/ib/runs/5');
    await click(byId('ibTab-cycles')!);
    expect(cancelLines()).toEqual(CANCEL_LINES);
    expect(named('Resume')).toHaveLength(1);
    release();
    await flush();
    failGets('/api/ib/runs/5');
    await click(byId('ibTab-corrections')!);
    expect(byId('runReadError')).not.toBeNull();
    expect(cancelLines()).toEqual(CANCEL_LINES);
    expect(named('Resume')).toHaveLength(1);
  });

  it('after a press whose read failed, a tab press that fails too brings nothing back', async () => {
    await render();
    detail = RESUMED;
    failGets('/api/ib/runs/5');
    await click(byId('ibHoldResume')!);
    await click(byId('ibTab-cycles')!);
    expect(cancelLines()).toEqual([]);
    expect(named('Resume')).toHaveLength(0);
  });

  it('when he comes back to the window it reads the run again', async () => {
    await render();
    // answered on Telegram
    detail = RESUMED;
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(byId('ibHoldBanner')).toBeNull();
    expect(named('Pause')).toHaveLength(1);
  });

  it('has one Resume and one primary button, and names the orders to cancel once', async () => {
    await render();
    expect(named('Resume')).toHaveLength(1);
    expect(named('Resume')[0]!.closest('[data-testid="ibHoldBanner"]')).not.toBeNull();
    expect(primaries()).toEqual(['Resume']);
    expect(cancelLines()).toEqual(CANCEL_LINES);
    expect(text('ibSplitPaused-2026-12-08')).toBe(
      'Resume above goes on with this count and leaves this question open. "Split as assumed" answers it and resumes the run in one press.',
    );
    expect(text('ibCancelledAbove')).toBe('The orders to cancel are listed at the top of this page.');
  });

  it('a run he paused himself: the card says only what Resume does', async () => {
    detail = { ...CHECK, run: { ...CHECK.run, pauseCause: null } };
    await render();
    expect(named('Resume')).toHaveLength(1);
    expect(text('ibSplitPaused-2026-12-08')).toBe('Resume above goes on with this count and leaves this question open.');
  });

  it('an asked split has no Resume anywhere, and its answer is the one primary button', async () => {
    detail = ASKED;
    await render();
    expect(named('Resume')).toHaveLength(0);
    expect(primaries()).toEqual(['Enter split ratio']);
    expect(byId('ibSplitPaused-2026-12-08')).toBeNull();
    expect(cancelLines()).toEqual(CANCEL_LINES);
  });

  it('paused by a split with nothing open: the banner has the Resume, the header none', async () => {
    detail = NOTHING_OPEN;
    await render();
    expect(named('Resume')).toHaveLength(1);
    expect(byId('ibHoldResume')).not.toBeNull();
    // his own pause keeps the header's
    detail = { ...NOTHING_OPEN, run: { ...IB_RUN, status: 'paused' } };
    await click(byId('ibTab-cycles')!);
    expect(byId('ibHoldBanner')).toBeNull();
    expect(named('Resume')).toHaveLength(1);
  });

  it('after Resume: the note names the replaced list, and "Split as assumed" is primary again', async () => {
    await render();
    detail = RESUMED;
    await click(byId('ibHoldResume')!);
    expect([...calls]).toEqual([{ method: 'PATCH', url: '/api/ib/runs/5', body: { status: 'active' } }]);
    expect(text('todayAnswerNote')).toBe(
      'New orders for today have been sent. They replace the list of 04:30 ET: cancel that one first, see "Orders for 2026-12-08" below.',
    );
    expect(text('ibAgain')).toContain('These orders replace the list of 04:30 ET.');
    expect(byId('ibHoldBanner')).toBeNull();
    expect(primaries()).toEqual(['Split as assumed']);
  });

  it.each([
    ['a recorded split', CHECK],
    ['nothing open', NOTHING_OPEN],
  ] as const)('a slow read after Resume offers no second Resume (%s)', async (_, before) => {
    detail = before;
    await render();
    detail = RESUMED;
    const release = holdGets('/api/ib/runs/5');
    await click(byId('ibHoldResume')!);
    expect(named('Resume')).toHaveLength(0);
    expect(page()).not.toContain('resume it');
    expect(page()).not.toContain('until you resume it');
    release();
    await flush();
    expect(named('Pause')).toHaveLength(1);
  });

  it.each([
    ['a recorded split', CHECK],
    ['nothing open', NOTHING_OPEN],
  ] as const)('a failed read after Resume says so with Retry, and offers no Resume (%s)', async (_, before) => {
    detail = before;
    await render();
    detail = RESUMED;
    const heal = failGets('/api/ib/runs/5');
    await click(byId('ibHoldResume')!);
    expect(byId('runReadError')).not.toBeNull();
    expect(named('Resume')).toHaveLength(0);
    expect(byId('splitPauseLine')).toBeNull();
    expect(page()).not.toContain('then resume');
    expect(byId('ibSplitPaused-2026-12-08')).toBeNull();
    // the Resume may have changed what is at the broker
    expect(cancelLines()).toEqual([]);
    heal();
    await click(byId('runReadError')!.querySelector('button')!);
    expect(byId('runReadError')).toBeNull();
    expect(byId('ibHoldBanner')).toBeNull();
    expect(named('Pause')).toHaveLength(1);
  });

  it('"Split as assumed" reads the run again, and no banner says it waits while that runs', async () => {
    await render();
    detail = RESUMED;
    const release = holdGets('/api/ib/runs/5');
    await click(byId('ibSplitAsAssumed-2026-12-08')!);
    expect(named('Resume')).toHaveLength(0);
    expect(page()).not.toContain('until you resume it');
    release();
    await flush();
    expect(byId('ibHoldBanner')).toBeNull();
    expect(text('todayAnswerNote')).toContain('They replace the list of 04:30 ET');
  });

  it('a failed read after "Split as assumed" does not ask for the answer again', async () => {
    await render();
    detail = RESUMED;
    failGets('/api/ib/runs/5');
    await click(byId('ibSplitAsAssumed-2026-12-08')!);
    expect(byId('runReadError')).not.toBeNull();
    expect(byId('ibSplitBanner')).toBeNull();
    expect(named('Resume')).toHaveLength(0);
    expect(cancelLines()).toEqual([]);
    expect(byId('ibCancelledAbove')).toBeNull();
  });

  /** "Split as assumed" refused: he answered it elsewhere, which resumed the run. */
  const refuseAsAssumed = () => {
    const real = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST' && String(input).endsWith('/corrections')
        ? Promise.resolve(new Response(JSON.stringify({ error: 'ib-split-answered' }), { status: 422 }))
        : real(input, init)) as typeof fetch;
  };

  it('a refused press on the split card reads the run again: the page is not left as it was', async () => {
    await render();
    refuseAsAssumed();
    detail = { ...RESUMED, plan: ibPlan({}) };
    await click(byId('ibSplitAsAssumed-2026-12-08')!);
    expect(named('Pause')).toHaveLength(1);
    expect(named('Resume')).toHaveLength(0);
    expect(byId('ibHoldBanner')).toBeNull();
    expect(byId('ibSplitBanner')).toBeNull();
    expect(byId('cancelOrders')).toBeNull();
  });

  it('while that read is slow, the split card has the refusal alone', async () => {
    await render();
    refuseAsAssumed();
    const release = holdGets('/api/ib/runs/5');
    await click(byId('ibSplitAsAssumed-2026-12-08')!);
    expect(byId('ibSplitBanner')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(byId('ibSplitBanner')!.querySelectorAll('button')).toHaveLength(0);
    expect(byId('ibSplitText-2026-12-08')).toBeNull();
    expect(cancelLines()).toEqual([]);
    release();
    await flush();
    // the split still stands: the card is back, with the words under it
    expect(byId('ibSplitText-2026-12-08')).not.toBeNull();
    expect(byId('ibSplitBanner')!.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('a refused Resume keeps its words after the run is read again', async () => {
    await render();
    patch.status = 409;
    patch.json = { error: 'split-unanswered', split: openSplit({ effectiveOn: '2026-12-08' }) };
    await click(buttonByText('Resume'));
    expect(alertText()).toBe('SOXL split on 2026-12-08 is not answered. Answer it on this page first.');
    expect(named('Resume')).toHaveLength(1);
  });

  it('a refused answer on the banner keeps its words after the run is read again', async () => {
    detail = { ...CHECK, splitHold: openSplit({ found: 'recorded' }), plan: { ...PAUSED_PLAN, assumedSplits: [] } };
    count.status = 409;
    count.json = { error: 'ib-cycle-closed' };
    await render();
    await click(buttonByText('Count the split'));
    expect(alertText()).toContain('the "no split" cannot be removed');
    expect(named('Fix shares and price')).toHaveLength(1);
  });

  it('a tab press during a slow re-read after Resume brings no second Resume', async () => {
    await render();
    detail = RESUMED;
    const first = holdGets('/api/ib/runs/5');
    await click(byId('ibHoldResume')!);
    const second = holdGets('/api/ib/runs/5');
    await click(byId('ibTab-cycles')!);
    first();
    await flush();
    expect(named('Resume')).toHaveLength(0);
    expect(page()).not.toContain('resume it');
    second();
    await flush();
    expect(named('Pause')).toHaveLength(1);
  });

  it.each(['slow', 'failed'] as const)('a Resume of a run he paused himself, with a %s re-read, never says it is still paused', async (kind) => {
    detail = { ...CHECK, run: { ...CHECK.run, pauseCause: null } };
    await render();
    detail = RESUMED;
    if (kind === 'slow') holdGets('/api/ib/runs/5');
    else failGets('/api/ib/runs/5');
    await click(byId('ibHoldResume')!);
    expect(text('todayAnswerNote')).toStartWith('New orders for today have been sent.');
    expect(byId('splitPauseStays')).toBeNull();
  });

  it.each(['slow', 'failed'] as const)('while the run is %s to read, the orders card does not say what comes next', async (kind) => {
    await render();
    expect(byId('ibCancelledNext')).not.toBeNull();
    detail = RESUMED;
    if (kind === 'slow') holdGets('/api/ib/runs/5');
    else failGets('/api/ib/runs/5');
    await click(byId('ibHoldResume')!);
    expect(byId('ibCancelled')).not.toBeNull();
    expect(byId('ibCancelledNext')).toBeNull();
  });

  it('after "nothing changed", a failed re-read names no order to cancel', async () => {
    await render();
    patch.json = { ok: true, today: { kind: 'sent', same: true } };
    failGets('/api/ib/runs/5');
    await click(byId('ibHoldResume')!);
    expect(text('todayAnswerNote')).toBe('Nothing changed. Place again only what you cancelled.');
    expect(byId('cancelOrders')).toBeNull();
    expect(byId('ibCancelledAbove')).toBeNull();
  });

  it.each(['slow', 'failed'] as const)('a refused "Count the split" keeps its words while the run is %s to read', async (kind) => {
    detail = { ...CHECK, splitHold: openSplit({ found: 'recorded' }), plan: { ...PAUSED_PLAN, assumedSplits: [] } };
    count.status = 409;
    count.json = { error: 'ib-cycle-closed' };
    await render();
    if (kind === 'slow') holdGets('/api/ib/runs/5');
    else failGets('/api/ib/runs/5');
    await click(buttonByText('Count the split'));
    // after a failed read the page's own error stands above it
    expect(byId('ibHoldBanner')!.querySelector('[role="alert"]')!.textContent).toContain('the "no split" cannot be removed');
    expect(named('Count the split')).toHaveLength(0);
  });

  it('a replaced list with no order to cancel is not named in the note', async () => {
    await render();
    detail = { ...RESUMED, dayCancel: ibDayCancel({ replacesAt: '04:30', orders: [] }) };
    await click(byId('ibHoldResume')!);
    expect(text('todayAnswerNote')).toBe('New orders for today have been sent.');
  });

  it('with no shares, neither the banner nor the card speaks of a count to fix', async () => {
    detail = { ...CHECK, books: { ...CHECK.books!, shares: 0 } };
    await render();
    expect(text('splitUntilResume')).toBe('The run stays paused until you resume it.');
    expect(byId('ibSplitPaused-2026-12-08')).toBeNull();
    expect(byId('ibSplitBanner')).not.toBeNull();
  });

  it('a read that failed on a plain look keeps the page and offers Retry', async () => {
    detail = IB_DETAIL;
    await render();
    failGets('/api/ib/runs/5');
    await click(byId('ibTab-cycles')!);
    expect(byId('runReadError')).not.toBeNull();
    expect(container.querySelector('h1')!.textContent).toContain('SOXL infinite');
  });
});
