// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunSplitViewDto } from '../api.runsplits.types';
import type { OpenSplitDto } from '../api.splitpause.types';
import { alertText, buttonByText, byId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { MrRunHost } from '../testing/mrRunHost';
import { RUN, runDetailRoutes } from '../testing/runDetail';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer, splitRoute } from '../testing/runSplits';
import { openSplit, STAYS_TEXT, TODAY_SENT } from '../testing/splitPause';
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

  const mount = async (split = splitRoute(1, SPLIT_HELD)) => {
    calls = installFetchStub([
      split,
      patch,
      { method: 'POST', url: '/api/runs/1/split-answers', status: 201, json: { answer: splitAnswer({ runId: 1 }), today: TODAY_SENT } },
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
    await mount();
    await act(async () => byId('splitHoldNone')!.click());
    await flush();
    expect(byId('todayAnswerNote')!.textContent).toBe('New orders for today have been sent.');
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
