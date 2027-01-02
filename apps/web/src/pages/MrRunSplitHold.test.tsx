// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunSplitViewDto } from '../api.runsplits.types';
import type { OpenSplitDto } from '../api.splitpause.types';
import { alertText, buttonByText, byId } from '../testing/dom';
import { failGets, holdGets, installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { MrRunHost } from '../testing/mrRunHost';
import { RUN, runDetailRoutes } from '../testing/runDetail';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer, splitRoute } from '../testing/runSplits';
import { CANCEL_LINES, CANCEL_LIST, openSplit, STAYS_TEXT, TODAY_SENT } from '../testing/splitPause';
import { countGets } from '../testing/upload';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunPage } = await import('./MrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('MrRunPage split hold', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let runGets = 0;
  let run: Record<string, unknown> = RUN;
  const patch = { method: 'PATCH' as const, url: '/api/mr/runs/1', status: 200, json: { ok: true, today: TODAY_SENT } as unknown };

  const post = { method: 'POST' as const, url: '/api/runs/1/split-answers', status: 201, json: {} as unknown };

  const mount = async (split = splitRoute(1, SPLIT_HELD)) => {
    calls = installFetchStub([
      split,
      patch,
      post,
      ...runDetailRoutes(() => {
        runGets += 1;
        return run;
      }),
    ]);
    await act(async () => root.render(d(MrRunHost, { page: MrRunPage, id: 1 })));
    await flush();
  };

  beforeEach(() => {
    runGets = 0;
    run = RUN;
    patch.status = 200;
    patch.json = { ok: true, today: TODAY_SENT };
    post.status = 201;
    post.json = { answer: splitAnswer({ runId: 1 }), today: TODAY_SENT };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    window.location.hash = '';
  });

  it('shows the banner of a held run between the actions and the stats, with the run page still there', async () => {
    await mount();
    const banner = byId('splitHoldBanner')!;
    expect(banner.querySelector('h2')!.textContent).toBe('Paused: split 1 for 10, not answered');
    expect(document.body.textContent).toContain('Buckets');
    const stats = document.querySelector('.grid')!;
    expect(banner.compareDocumentPosition(stats) & 4).toBeTruthy();
  });

  it('a tab press reads the run behind the banner, which keeps what it shows', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: openSplit() };
    await mount(splitRoute(1, { ...SPLIT_HELD, cancel: CANCEL_LIST }));
    const before = runGets;
    holdGets('/api/mr/runs/1');
    await act(async () => buttonByText('Orders').click());
    await flush();
    expect(byId('cancelOrders')).not.toBeNull();
    expect(byId('splitHoldConfirm')).not.toBeNull();
    expect(runGets).toBe(before);
  });

  it('an answer reads the run again', async () => {
    await mount();
    const before = runGets;
    await act(async () => byId('splitHoldNone')!.click());
    await flush();
    expect(calls.map((c) => [c.method, c.url, c.body])).toContainEqual([
      'POST', '/api/runs/1/split-answers', { effectiveOn: SPLIT_DAY, kind: 'none', sharesBefore: 45 },
    ]);
    expect(runGets).toBeGreaterThan(before);
  });

  it('an answer given on the Fills tab reads the list again', async () => {
    await mount();
    await act(async () => buttonByText('Fills').click());
    await flush();
    const fillGets = countGets('/api/mr/runs/1/fills');
    await act(async () => byId('splitHoldNone')!.click());
    await flush();
    expect(fillGets()).toBe(1);
  });

  it('a refused Resume names the split, and the page reads the split again', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split' };
    const split = splitRoute(1, SPLIT_NOTHING);
    await mount(split);
    expect(byId('splitHoldConfirm')).toBeNull();
    patch.status = 409;
    patch.json = { error: 'split-unanswered', split: openSplit() };
    split.json = SPLIT_HELD;
    await act(async () => buttonByText('Resume').click());
    await flush();
    expect(alertText()).toBe('QQQ split on 2026-12-08 is not answered. Answer it on this page first.');
    expect(byId('splitHoldConfirm')).not.toBeNull();
  });

  /** Every Resume of the page, as where it is. */
  const resumes = () => [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Resume')
    .map((b) => (b.closest('[data-testid="splitHoldBanner"]') ? 'banner' : 'header'));

  const ONE_RESUME: [string, 'split' | null, OpenSplitDto | null, RunSplitViewDto, ('banner' | 'header')[]][] = [
    ['not answered', 'split', openSplit(), SPLIT_HELD, []],
    ['answered by itself', 'split', null, { ...SPLIT_NOTHING, answers: [splitAnswer({ kind: 'auto' })] }, ['banner']],
    ['with a removed split', 'split', openSplit({ found: 'removed', question: false }), { ...SPLIT_NOTHING, hold: { ...SPLIT_HELD.hold!, found: 'removed' as const, question: false } }, ['banner']],
    ['he paused himself, not answered', null, openSplit(), SPLIT_HELD, []],
    ['he paused himself, answered', null, null, SPLIT_NOTHING, ['header']],
  ];
  it.each(ONE_RESUME)('one Resume: a run %s', async (_name, pauseCause, splitHold, view, shown) => {
    run = { ...RUN, status: 'paused', pauseCause, splitHold };
    await mount(splitRoute(1, view));
    expect(resumes()).toEqual(shown);
    expect(buttonByText('Close')).toBeDefined();
  });

  const bannerText = () => byId('splitHoldBanner')?.textContent ?? '';
  const RESUME_IT = 'nothing left to answer';
  const press = async (id: string) => {
    await act(async () => byId(id)!.click());
    await flush();
  };

  /** The run after an answer: one its split paused goes on, one he paused himself waits for him. */
  const answeredRun = (pauseCause: 'split' | null) =>
    pauseCause === 'split' ? { ...RUN, splitHold: null } : { ...RUN, status: 'paused', pauseCause, splitHold: null };
  /** What the server says of today for each: a run that goes on is sent its orders, one he paused does not go on. */
  const answeredToday = (pauseCause: 'split' | null) => (pauseCause === 'split' ? TODAY_SENT : { kind: 'none', why: 'inactive' });
  const bannerButtons = () => [...(byId('splitHoldBanner')?.querySelectorAll('button') ?? [])].map((b) => b.textContent);

  it.each([
    ['split', []],
    [null, ['header']],
  ] as const)('a slow re-read after an answer never shows the run as still paused (cause %s)', async (pauseCause, shown) => {
    run = { ...RUN, status: 'paused', pauseCause, splitHold: openSplit() };
    const split = splitRoute(1, SPLIT_HELD);
    post.json = { answer: splitAnswer({ runId: 1 }), today: answeredToday(pauseCause) };
    await mount(split);
    run = answeredRun(pauseCause);
    split.json = { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 1 })] };
    const release = holdGets('/api/mr/runs/1');
    await press('splitHoldConfirm');
    expect(bannerText()).not.toContain(RESUME_IT);
    expect(bannerText()).not.toContain('not answered');
    expect(bannerButtons()).toEqual([]);
    release();
    await flush();
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(resumes()).toEqual([...shown]);
  });

  it.each([
    ['split', []],
    [null, ['header']],
  ] as const)('a failed re-read after an answer shows the error with Retry and no Resume (cause %s)', async (pauseCause, shown) => {
    run = { ...RUN, status: 'paused', pauseCause, splitHold: openSplit() };
    const split = splitRoute(1, SPLIT_HELD);
    post.json = { answer: splitAnswer({ runId: 1 }), today: answeredToday(pauseCause) };
    await mount(split);
    run = answeredRun(pauseCause);
    split.json = { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 1 })] };
    const heal = failGets('/api/mr/runs/1');
    await press('splitHoldConfirm');
    expect(byId('runReadError')).not.toBeNull();
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(bannerText()).not.toContain(RESUME_IT);
    expect(bannerText()).not.toContain(STAYS_TEXT);
    expect(resumes()).toEqual([]);
    heal();
    await act(async () => byId('runReadError')!.querySelector('button')!.click());
    await flush();
    expect(byId('runReadError')).toBeNull();
    expect(resumes()).toEqual([...shown]);
  });

  it('a failed look at the page keeps the orders to cancel and the Resume that the banner read with them', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: null };
    await mount(splitRoute(1, { ...SPLIT_NOTHING, cancel: CANCEL_LIST }));
    failGets('/api/mr/runs/1');
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(byId('runReadError')).not.toBeNull();
    expect([...byId('cancelOrders')!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(CANCEL_LINES);
    expect(resumes()).toEqual(['banner']);
  });

  it.each([
    ['split', []],
    [null, ['header']],
  ] as const)('an answer refused because the run moved reads the run again (cause %s)', async (pauseCause, shown) => {
    run = { ...RUN, status: 'paused', pauseCause, splitHold: openSplit() };
    const split = splitRoute(1, SPLIT_HELD);
    await mount(split);
    // answered elsewhere
    run = answeredRun(pauseCause);
    split.json = { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 1 })] };
    post.status = 409;
    post.json = { error: 'split-stale' };
    await press('splitHoldConfirm');
    expect(byId('splitHoldConfirm')).toBeNull();
    expect(bannerText()).not.toContain(RESUME_IT);
    expect(alertText()).not.toBe('');
    expect(resumes()).toEqual([...shown]);
  });

  it('a split closed between the page\'s read and the banner\'s: the next look at the page gives the header its Resume', async () => {
    run = { ...RUN, status: 'paused', pauseCause: null, splitHold: openSplit() };
    await mount(splitRoute(1, SPLIT_NOTHING));
    expect(resumes()).toEqual([]);
    run = { ...RUN, status: 'paused', pauseCause: null, splitHold: null };
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(resumes()).toEqual(['header']);
  });

  it.each(['slow', 'failed'] as const)('a Resume of a run he paused himself, with a %s re-read, never says it is still paused', async (kind) => {
    run = { ...RUN, status: 'paused', pauseCause: null };
    await mount(splitRoute(1, SPLIT_NOTHING));
    run = { ...RUN, splitHold: null };
    if (kind === 'slow') holdGets('/api/mr/runs/1');
    else failGets('/api/mr/runs/1');
    await act(async () => buttonByText('Resume').click());
    await flush();
    expect(byId('todayAnswerNote')!.textContent).toBe('New orders for today have been sent.');
    expect(byId('splitPauseStays')).toBeNull();
  });

  it.each(['slow', 'failed'] as const)('after a refused answer, a %s re-read keeps the refusal, and says nothing that moved', async (kind) => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: openSplit() };
    const split = splitRoute(1, { ...SPLIT_HELD, cancel: CANCEL_LIST });
    await mount(split);
    run = answeredRun('split');
    split.json = { ...SPLIT_NOTHING, answers: [splitAnswer({ runId: 1 })] };
    post.status = 409;
    post.json = { error: 'split-stale' };
    let release = () => {};
    let heal = () => {};
    if (kind === 'slow') release = holdGets('/api/mr/runs/1');
    else heal = failGets('/api/mr/runs/1');
    await press('splitHoldConfirm');
    expect(alertText()).not.toBe('');
    expect(byId('splitHoldConfirm')).toBeNull();
    expect(bannerText()).not.toContain('not answered');
    expect(resumes()).toEqual([]);
    if (kind === 'slow') {
      // neither the orders to cancel nor the question: the answer may stand, and they with it not
      expect(byId('cancelOrders')).toBeNull();
      expect(byId('splitHoldText')).toBeNull();
      release();
    } else {
      expect(byId('runReadError')).not.toBeNull();
      heal();
      await act(async () => byId('runReadError')!.querySelector('button')!.click());
    }
    await flush();
    expect(alertText()).not.toBe('');
    expect(byId('splitHoldAnswered')).not.toBeNull();
    expect(byId('runReadError')).toBeNull();
  });

  it.each([
    ['a tab press', (): void => buttonByText('Fills').click()],
    ['a look at the page', (): void => void window.dispatchEvent(new Event('focus'))],
  ] as const)('%s during a slow re-read does not bring back the run as it was', async (_name, look) => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: null };
    const split = splitRoute(1, { ...SPLIT_NOTHING, cancel: CANCEL_LIST });
    await mount(split);
    run = { ...RUN, splitHold: null };
    split.json = SPLIT_NOTHING;
    const first = holdGets('/api/mr/runs/1');
    await press('splitHoldResume');
    const second = holdGets('/api/mr/runs/1');
    await act(async () => look());
    await flush();
    first();
    await flush();
    expect(byId('splitHoldResume')).toBeNull();
    expect(bannerText()).not.toContain(RESUME_IT);
    second();
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
    expect(buttonByText('Pause')).toBeDefined();
  });

  it.each([
    ['a removal', { ...SPLIT_HELD.hold!, found: 'removed' as const, source: 'owner' as const, question: false }, 'then resume'],
    ['his own split', { ...SPLIT_HELD.hold!, found: 'recorded' as const, source: 'owner' as const, recorded: true }, 'until you answer'],
  ])('while the run is read again, the sentence of %s, which asks him to act, is left out', async (_name, hold, asks) => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: openSplit({ found: hold.found, question: hold.question }) };
    const view = hold.question ? { ...SPLIT_HELD, hold } : { ...SPLIT_NOTHING, hold };
    await mount(splitRoute(1, view));
    expect(bannerText()).toContain(asks);
    holdGets('/api/mr/runs/1');
    await press(hold.question ? 'splitHoldNone' : 'splitHoldResume');
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('a removed split that only the banner has read yet adds no second Resume', async () => {
    run = { ...RUN, status: 'paused', pauseCause: null, splitHold: null };
    await mount(splitRoute(1, { ...SPLIT_NOTHING, hold: { ...SPLIT_HELD.hold!, found: 'removed', question: false } }));
    expect(byId('splitHoldText')).not.toBeNull();
    expect(resumes()).toEqual(['header']);
  });

  const REMOVED = { ...SPLIT_NOTHING, hold: { ...SPLIT_HELD.hold!, found: 'removed' as const, question: false } };

  it('a failed re-read after a Resume leaves no "resume it" with the list from before', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: null };
    const split = splitRoute(1, { ...SPLIT_NOTHING, cancel: CANCEL_LIST });
    await mount(split);
    split.json = SPLIT_NOTHING;
    failGets('/api/mr/runs/1');
    await press('splitHoldResume');
    expect(byId('runReadError')).not.toBeNull();
    expect(byId('todayAnswerNote')).not.toBeNull();
    expect(bannerText()).not.toContain(RESUME_IT);
    expect(byId('cancelOrders')).toBeNull();
    expect(resumes()).toEqual([]);
  });

  it('a refused Resume with a slow re-read does not word the run as it was over what is read now', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: openSplit({ found: 'removed', question: false }) };
    const split = splitRoute(1, REMOVED);
    await mount(split);
    // resumed elsewhere
    run = { ...RUN, splitHold: null };
    split.json = SPLIT_NOTHING;
    patch.status = 409;
    patch.json = { error: 'invalid transition' };
    const release = holdGets('/api/mr/runs/1');
    await press('splitHoldResume');
    expect(bannerText()).not.toContain(RESUME_IT);
    release();
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('a tab press after an answer given elsewhere reads the run before the banner', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: openSplit() };
    const split = splitRoute(1, SPLIT_HELD);
    await mount(split);
    run = { ...RUN, splitHold: null };
    split.json = SPLIT_NOTHING;
    const release = holdGets('/api/mr/runs/1');
    await act(async () => buttonByText('Fills').click());
    await flush();
    expect(bannerText()).not.toContain(RESUME_IT);
    release();
    await flush();
    expect(byId('splitHoldBanner')).toBeNull();
  });

  it('the banner\'s Resume resumes, says what became of today\'s orders, and the banner reads the split again', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: openSplit({ found: 'removed', question: false }) };
    const split = splitRoute(1, { ...SPLIT_NOTHING, hold: { ...SPLIT_HELD.hold!, found: 'removed', question: false } });
    await mount(split);
    run = { ...RUN, splitHold: null };
    split.json = SPLIT_NOTHING;
    await act(async () => byId('splitHoldResume')!.click());
    await flush();
    expect(calls.map((c) => [c.method, c.url, c.body])).toContainEqual(['PATCH', '/api/mr/runs/1', { status: 'active' }]);
    expect(byId('todayAnswerNote')!.textContent).toBe('New orders for today have been sent.');
    expect(byId('splitHoldBanner')).toBeNull();
    expect(resumes()).toEqual([]);
  });

  it('a split that shows when the page is looked at again is read by the banner, and the header keeps no Resume', async () => {
    const split = splitRoute(1, SPLIT_NOTHING);
    await mount(split);
    expect(byId('splitHoldBanner')).toBeNull();
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: openSplit() };
    split.json = SPLIT_HELD;
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(byId('splitHoldConfirm')).not.toBeNull();
    expect(resumes()).toEqual([]);
  });

  it('a split view that cannot be read leaves the header its Resume, until a Retry reads it', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split', splitHold: null };
    const split = splitRoute(1, SPLIT_NOTHING);
    split.status = 500;
    await mount(split);
    expect(resumes()).toEqual(['header']);
    split.status = 200;
    await act(async () => byId('splitHoldRetry')!.click());
    await flush();
    expect(resumes()).toEqual(['banner']);
  });

  it('Resume and an answer say what became of today\'s orders', async () => {
    run = { ...RUN, status: 'paused', pauseCause: null };
    await mount(splitRoute(1, SPLIT_NOTHING));
    await act(async () => buttonByText('Resume').click());
    await flush();
    expect(byId('todayAnswerNote')!.textContent).toBe('New orders for today have been sent.');
  });

  it('the note of an answer outlives the banner, with the line of a run he paused himself', async () => {
    run = { ...RUN, status: 'paused', pauseCause: null };
    post.json = { answer: splitAnswer({ runId: 1 }), today: answeredToday(null) };
    await mount();
    await act(async () => byId('splitHoldNone')!.click());
    await flush();
    expect(byId('todayAnswerNote')).toBeNull();
    expect(byId('splitPauseStays')!.textContent).toBe(STAYS_TEXT);
  });

  it('Resume on a run already resumed elsewhere says so and reads the page again', async () => {
    run = { ...RUN, status: 'paused', pauseCause: 'split' };
    await mount(splitRoute(1, SPLIT_NOTHING));
    patch.status = 409;
    patch.json = { error: 'invalid transition' };
    run = { ...RUN };
    const before = runGets;
    await act(async () => buttonByText('Resume').click());
    await flush();
    expect(alertText()).toBe('The status of this run had changed already, so nothing was done.');
    expect(runGets).toBeGreaterThan(before);
    expect(buttonByText('Pause')).toBeDefined();
  });
});
