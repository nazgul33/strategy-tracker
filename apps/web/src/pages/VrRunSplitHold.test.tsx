// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { failGets, holdGets, installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer, splitRoute } from '../testing/runSplits';
import type { RunSplitViewDto } from '../api.runsplits.types';
import type { OpenSplitDto } from '../api.splitpause.types';
import { CANCEL_LIST, openSplit, STAYS_TEXT, TODAY_SENT } from '../testing/splitPause';
import { VR_DETAIL, VR_FILLS } from '../testing/vr';
import { alertText, buttonByText, byId } from '../testing/dom';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrRunPage } = await import('./VrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('VrRunPage split hold', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let detailGets = 0;
  let detail: unknown = VR_DETAIL;
  const patch = { method: 'PATCH' as const, url: '/api/vr/runs/5', status: 200, json: { ok: true, today: TODAY_SENT } as unknown };
  const paused = { ...VR_DETAIL, run: { ...VR_DETAIL.run, status: 'paused' as const } };
  /** A run its split paused: the detail's `splitHold` is the open split. */
  const pausedBy = (pauseCause: 'split' | null, splitHold: OpenSplitDto | null) => ({ ...VR_DETAIL, run: { ...paused.run, pauseCause }, splitHold });
  const resumes = () => [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Resume')
    .map((b) => (b.closest('[data-testid="splitHoldBanner"]') ? 'banner' : 'header'));
  const stat = (label: string) => [...byId('vrSummary')!.querySelectorAll('div.grid > div')].find((el) => el.firstElementChild!.textContent === label)!;

  const mount = async (split = splitRoute(5, SPLIT_HELD), first: Route[] = []) => {
    calls = installFetchStub([
      ...first,
      split,
      patch,
      { method: 'POST', url: '/api/runs/5/split-answers', status: 201, json: { answer: splitAnswer({ runId: 5 }), today: TODAY_SENT } },
      { url: '/fills', json: [] },
      {
        url: '/api/vr/runs/5',
        get json() {
          detailGets += 1;
          return detail;
        },
      },
    ]);
    await act(async () => root.render(d(VrRunPage, { id: 5 })));
    await flush();
  };

  beforeEach(() => {
    detailGets = 0;
    detail = VR_DETAIL;
    patch.status = 200;
    patch.json = { ok: true, today: TODAY_SENT };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the banner of a held run above the summary', async () => {
    await mount();
    const banner = byId('splitHoldBanner')!;
    expect(banner.querySelector('h2')!.textContent).toBe('Paused: split 1 for 10, not answered');
    expect(banner.compareDocumentPosition(byId('vrSummary')!) & 4).toBeTruthy();
  });

  it('shows nothing for a run that is not held', async () => {
    await mount(splitRoute(5, SPLIT_NOTHING));
    expect(byId('splitHoldBanner')).toBeNull();
    expect(byId('vrSummary')).not.toBeNull();
  });

  it('after he deletes the fill the banner names, the banner is read again and Confirm comes on', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5, { ...SPLIT_HELD, fillsAfter: [{ date: SPLIT_DAY, count: 1 }] });
    let fills = [{ ...VR_FILLS[0]!, filledOn: SPLIT_DAY }];
    await mount(split, [
      { method: 'DELETE', url: '/api/vr/runs/5/fills/12', json: {} },
      { url: '/fills', get json() { return fills; } },
    ]);
    expect((byId('splitHoldConfirm') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => byId('vrFillDelete-12')!.click());
    await flush();
    split.json = SPLIT_HELD;
    fills = [];
    await act(async () => buttonByText('Delete for real').click());
    await flush();
    expect(byId('splitHoldFillsAfter')).toBeNull();
    expect((byId('splitHoldConfirm') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a tab press reads the run behind the banner, which keeps what it shows', async () => {
    detail = pausedBy('split', openSplit());
    await mount(splitRoute(5, { ...SPLIT_HELD, cancel: CANCEL_LIST }), [{ url: '/fills', json: [] }]);
    holdGets('/api/vr/runs/5');
    await act(async () => byId('vrTab-fills')!.click());
    await flush();
    expect(byId('cancelOrders')).not.toBeNull();
    expect(byId('splitHoldConfirm')).not.toBeNull();
  });

  it('when he comes back to the window it reads the run again', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5, SPLIT_HELD);
    await mount(split);
    // answered on Telegram
    detail = VR_DETAIL;
    split.json = SPLIT_NOTHING;
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
    expect(byId('vrBuyLadder')).not.toBeNull();
  });

  it('an answer reads the run again', async () => {
    await mount();
    const before = detailGets;
    await act(async () => byId('splitHoldNone')!.click());
    await flush();
    expect(calls.map((c) => [c.method, c.url, c.body])).toContainEqual([
      'POST', '/api/runs/5/split-answers', { effectiveOn: SPLIT_DAY, kind: 'none', sharesBefore: 45 },
    ]);
    expect(detailGets).toBeGreaterThan(before);
  });

  it('a refused Resume names the split, and the page reads the split again', async () => {
    detail = paused;
    const split = splitRoute(5, SPLIT_NOTHING);
    await mount(split);
    patch.status = 409;
    patch.json = { error: 'split-unanswered', split: openSplit() };
    split.json = SPLIT_HELD;
    await act(async () => buttonByText('Resume').click());
    await flush();
    expect(alertText()).toBe(`${VR_DETAIL.run.ticker} split on 2026-12-08 is not answered. Answer it on this page first.`);
    expect(byId('splitHoldBanner')).not.toBeNull();
  });

  it('Resume says what became of today\'s orders', async () => {
    detail = paused;
    await mount(splitRoute(5, SPLIT_NOTHING));
    await act(async () => buttonByText('Resume').click());
    await flush();
    expect(byId('todayAnswerNote')!.textContent).toBe('New orders for today have been sent.');
  });

  it('Resume on a run already resumed elsewhere says so and reads the page again', async () => {
    detail = paused;
    await mount(splitRoute(5, SPLIT_NOTHING));
    patch.status = 409;
    patch.json = { error: 'invalid transition' };
    detail = VR_DETAIL;
    const before = detailGets;
    await act(async () => buttonByText('Resume').click());
    await flush();
    expect(alertText()).toBe('The status of this run had changed already, so nothing was done.');
    expect(detailGets).toBeGreaterThan(before);
    expect(buttonByText('Pause')).toBeDefined();
  });

  const ONE_RESUME: [string, 'split' | null, OpenSplitDto | null, RunSplitViewDto, ('banner' | 'header')[]][] = [
    ['not answered', 'split', openSplit(), SPLIT_HELD, []],
    ['answered by itself', 'split', null, { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 5, kind: 'auto' })] }, ['banner']],
    ['he paused himself, not answered', null, openSplit(), SPLIT_HELD, []],
    ['he paused himself, answered', null, null, SPLIT_NOTHING, ['header']],
  ];
  it.each(ONE_RESUME)('one Resume: a run %s', async (_name, pauseCause, splitHold, view, shown) => {
    detail = pausedBy(pauseCause, splitHold);
    await mount(splitRoute(5, view));
    expect(resumes()).toEqual(shown);
    expect(buttonByText('Close')).toBeDefined();
  });

  it('a split view that cannot be read leaves the header its Resume', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5);
    split.status = 500;
    await mount(split);
    expect(resumes()).toEqual(['header']);
    expect(byId('splitHoldRetry')).not.toBeNull();
  });

  it('the banner\'s Resume resumes the run', async () => {
    detail = pausedBy('split', null);
    await mount(splitRoute(5, SPLIT_NOTHING));
    detail = VR_DETAIL;
    await act(async () => byId('splitHoldResume')!.click());
    await flush();
    expect(calls.map((c) => [c.method, c.url, c.body])).toContainEqual(['PATCH', '/api/vr/runs/5', { status: 'active' }]);
    expect(byId('splitHoldBanner')).toBeNull();
    expect(byId('todayAnswerNote')).not.toBeNull();
  });

  const LISTED = 'The ladder waits for your answer. The rungs that were out are listed above: cancel them at your broker.';
  const NOT_ANSWERED = 'Paused: split 2 for 1, not answered';
  const ladder = () => byId('vrLadderOnSplit')!.textContent;

  it('with a split open there is no Value, no Profit and no ladder', async () => {
    detail = pausedBy('split', openSplit());
    await mount(splitRoute(5, { ...SPLIT_HELD, cancel: CANCEL_LIST }));
    expect(stat('Value').textContent).toBe('Value—Not counted while a split is open');
    expect(stat('Profit').textContent).toBe('Profit—');
    expect(stat('Profit').innerHTML).not.toContain('text-positive');
    expect(ladder()).toBe(LISTED);
    expect(byId('vrBuyLadder')).toBeNull();
    expect(byId('vrSellLadder')).toBeNull();
  });

  it('the ladder card does not say "listed above" under a banner with no list', async () => {
    detail = pausedBy('split', openSplit());
    await mount(splitRoute(5, SPLIT_HELD));
    expect(ladder()).toBe(NOT_ANSWERED);
  });

  it('the ladder card does not say "listed above" while the banner is read, nor when it cannot be', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5, { ...SPLIT_HELD, cancel: CANCEL_LIST });
    split.status = 500;
    await mount(split);
    expect(ladder()).toBe(NOT_ANSWERED);
    split.status = 200;
    const release = holdGets('/api/runs/5/split');
    await act(async () => byId('splitHoldRetry')!.click());
    await flush();
    expect(ladder()).toBe(NOT_ANSWERED);
    release();
    await flush();
    expect(ladder()).toBe(LISTED);
  });

  it('without an open split the figures and the ladders are there', async () => {
    detail = pausedBy(null, null);
    await mount(splitRoute(5, SPLIT_NOTHING));
    expect(stat('Value').textContent).not.toContain('—');
    expect(byId('vrBuyLadder')).not.toBeNull();
    expect(byId('vrLadderOnSplit')).toBeNull();
  });

  it('paused by a split with none open: no ladder under the banner, and no card while a Resume is read', async () => {
    detail = pausedBy('split', null);
    await mount(splitRoute(5, { ...SPLIT_NOTHING, cancel: CANCEL_LIST }));
    expect(stat('Value').textContent).not.toContain('—');
    expect(ladder()).toBe('Paused by a split, nothing left to answer: resume it');
    expect(byId('vrBuyLadder')).toBeNull();
    detail = VR_DETAIL;
    const release = holdGets('/api/vr/runs/5');
    await press('splitHoldResume');
    expect(byId('vrLadderOnSplit')).toBeNull();
    release();
    await flush();
    expect(byId('vrBuyLadder')).not.toBeNull();
  });

  it.each([
    ['no rung left', { ladder: { ...VR_DETAIL.ladder, buy: [], sell: [] } }],
    ['no cycle yet', { cycle: null }],
    ['a buy to make', { books: { ...VR_DETAIL.books, shares: 0 }, buyInstruction: { shares: 100, targetCents: 400_000 } }],
    ['no close for the first buy', { books: { ...VR_DETAIL.books, shares: 0 }, buyInstruction: null }],
  ] as const)('with a split open the card says nothing else: %s', async (_name, over) => {
    detail = { ...pausedBy('split', openSplit()), ...over };
    await mount();
    expect(ladder()).toBe(NOT_ANSWERED);
    for (const id of ['vrBuyInstruction', 'vrBuyPending', 'vrLadderNextCycle', 'vrBuyLadder']) expect(byId(id)).toBeNull();
  });

  /** The run after an answer: one its split paused goes on, one he paused himself waits for him. */
  const answeredRun = (pauseCause: 'split' | null) => (pauseCause === 'split' ? VR_DETAIL : pausedBy(null, null));
  const click = async (button: HTMLElement) => {
    await act(async () => button.click());
    await flush();
  };

  it('while the run is read again after an answer, the ladder card does not say it waits for one', async () => {
    detail = pausedBy('split', openSplit());
    await mount(splitRoute(5, { ...SPLIT_HELD, cancel: CANCEL_LIST }));
    detail = VR_DETAIL;
    const release = holdGets('/api/vr/runs/5');
    await click(byId('splitHoldNone')!);
    expect(byId('vrLadderOnSplit')).toBeNull();
    release();
    await flush();
    expect(byId('vrBuyLadder')).not.toBeNull();
  });

  it('a tab press during a slow re-read after a Resume brings no second Resume', async () => {
    detail = pausedBy('split', null);
    const split = splitRoute(5, SPLIT_NOTHING);
    await mount(split);
    detail = VR_DETAIL;
    const first = holdGets('/api/vr/runs/5');
    await click(byId('splitHoldResume')!);
    const second = holdGets('/api/vr/runs/5');
    await click(byId('vrTab-alerts')!);
    first();
    await flush();
    expect(byId('splitHoldResume')).toBeNull();
    expect(byId('splitHoldBanner')?.textContent ?? '').not.toContain('nothing left to answer');
    second();
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
    expect(buttonByText('Pause')).toBeDefined();
  });

  it('a refused answer with a slow re-read keeps its words and offers nothing that moved', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5, { ...SPLIT_HELD, cancel: CANCEL_LIST });
    await mount(split);
    calls.length = 0;
    const real = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? Promise.resolve(new Response(JSON.stringify({ error: 'split-stale' }), { status: 409 }))
        : real(input, init)) as typeof fetch;
    detail = VR_DETAIL;
    split.json = SPLIT_NOTHING;
    const release = holdGets('/api/vr/runs/5');
    await click(byId('splitHoldNone')!);
    expect(alertText()).not.toBe('');
    expect(byId('splitHoldConfirm')).toBeNull();
    expect(byId('cancelOrders')).toBeNull();
    expect(byId('splitHoldText')).toBeNull();
    expect(byId('splitHoldBanner')!.textContent).not.toContain('not answered');
    release();
    await flush();
    expect(byId('vrBuyLadder')).not.toBeNull();
  });

  it.each([
    ['split', []],
    [null, ['header']],
  ] as const)('a slow re-read after an answer never shows the run as still paused (cause %s)', async (pauseCause, shown) => {
    detail = pausedBy(pauseCause, openSplit());
    const split = splitRoute(5, SPLIT_HELD);
    await mount(split);
    detail = answeredRun(pauseCause);
    split.json = { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 5 })] };
    const release = holdGets('/api/vr/runs/5');
    await act(async () => byId('splitHoldNone')!.click());
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
    release();
    await flush();
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(resumes()).toEqual([...shown]);
  });

  it.each([
    ['split', []],
    [null, ['header']],
  ] as const)('a failed re-read after an answer shows the error with Retry and no Resume (cause %s)', async (pauseCause, shown) => {
    detail = pausedBy(pauseCause, openSplit());
    const split = splitRoute(5, SPLIT_HELD);
    await mount(split);
    detail = answeredRun(pauseCause);
    split.json = { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 5 })] };
    const heal = failGets('/api/vr/runs/5');
    await act(async () => byId('splitHoldNone')!.click());
    await flush();
    expect(byId('runReadError')).not.toBeNull();
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(byId('splitHoldBanner')!.textContent).not.toContain('nothing left to answer');
    expect(resumes()).toEqual([]);
    heal();
    await act(async () => byId('runReadError')!.querySelector('button')!.click());
    await flush();
    expect(byId('runReadError')).toBeNull();
    expect(resumes()).toEqual([...shown]);
  });

  const REMOVED = { ...SPLIT_NOTHING, hold: { ...SPLIT_HELD.hold!, found: 'removed' as const, question: false } };
  const press = async (id: string) => {
    await act(async () => byId(id)!.click());
    await flush();
  };
  const bannerText = () => byId('splitHoldBanner')?.textContent ?? '';

  it('a failed re-read after a Resume leaves no "resume it" with the list from before', async () => {
    detail = pausedBy('split', null);
    const split = splitRoute(5, { ...SPLIT_NOTHING, cancel: CANCEL_LIST });
    await mount(split);
    split.json = SPLIT_NOTHING;
    failGets('/api/vr/runs/5');
    await press('splitHoldResume');
    expect(byId('runReadError')).not.toBeNull();
    expect(bannerText()).not.toContain('nothing left to answer');
    expect(byId('cancelOrders')).toBeNull();
    expect(resumes()).toEqual([]);
  });

  it('a refused Resume with a slow re-read does not word the run as it was over what is read now', async () => {
    detail = pausedBy('split', openSplit({ found: 'removed', question: false }));
    const split = splitRoute(5, REMOVED);
    await mount(split);
    // resumed elsewhere
    detail = VR_DETAIL;
    split.json = SPLIT_NOTHING;
    patch.status = 409;
    patch.json = { error: 'invalid transition' };
    const release = holdGets('/api/vr/runs/5');
    await press('splitHoldResume');
    expect(bannerText()).not.toContain('nothing left to answer');
    release();
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('a tab press after an answer given elsewhere reads the run before the banner', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5, SPLIT_HELD);
    await mount(split);
    detail = VR_DETAIL;
    split.json = SPLIT_NOTHING;
    const release = holdGets('/api/vr/runs/5');
    await press('vrTab-fills');
    expect(bannerText()).not.toContain('nothing left to answer');
    release();
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('after an answer with a failed re-read the ladder card does not say the split is still unanswered', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5, SPLIT_HELD);
    await mount(split);
    expect(byId('vrLadderOnSplit')).not.toBeNull();
    split.json = { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 5 })] };
    const heal = failGets('/api/vr/runs/5');
    await press('splitHoldNone');
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(byId('vrLadderOnSplit')).toBeNull();
    detail = VR_DETAIL;
    heal();
    await act(async () => byId('runReadError')!.querySelector('button')!.click());
    await flush();
    expect(byId('vrBuyLadder')).not.toBeNull();
  });

  it('a split closed between the page\'s read and the banner\'s: a tab press gives the header its Resume', async () => {
    detail = pausedBy(null, openSplit());
    await mount(splitRoute(5, SPLIT_NOTHING));
    expect(resumes()).toEqual([]);
    detail = pausedBy(null, null);
    await act(async () => byId('vrTab-fills')!.click());
    await flush();
    expect(resumes()).toEqual(['header']);
  });
});
