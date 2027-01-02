// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer, splitRoute } from '../testing/runSplits';
import type { RunSplitViewDto } from '../api.runsplits.types';
import type { OpenSplitDto } from '../api.splitpause.types';
import { openSplit, STAYS_TEXT, TODAY_SENT } from '../testing/splitPause';
import { VR_DETAIL } from '../testing/vr';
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

  const mount = async (split = splitRoute(5, SPLIT_HELD)) => {
    calls = installFetchStub([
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

  it('with a split open there is no Value, no Profit and no ladder', async () => {
    detail = pausedBy('split', openSplit());
    await mount();
    expect(stat('Value').textContent).toBe('Value—Not counted while a split is open');
    expect(stat('Profit').textContent).toBe('Profit—');
    expect(stat('Profit').innerHTML).not.toContain('text-positive');
    expect(byId('vrLadderOnSplit')!.textContent).toBe('The ladder waits for your answer. The rungs that were out are listed above: cancel them at your broker.');
    expect(byId('vrBuyLadder')).toBeNull();
    expect(byId('vrSellLadder')).toBeNull();
  });

  it.each([
    ['a run the split paused', 'split', 'Paused: split 2 for 1, check the count and resume'],
    ['a run he paused himself', null, `Paused: split 2 for 1, check the count and resume${STAYS_TEXT}`],
  ] as const)('with nothing left to answer the ladder card says what the banner heads with: %s', async (_name, pauseCause, said) => {
    const removed = { found: 'removed', question: false } as const;
    detail = pausedBy(pauseCause, openSplit(removed));
    await mount(splitRoute(5, { ...SPLIT_NOTHING, hold: { ...SPLIT_HELD.hold!, ...removed } }));
    expect(byId('vrLadderOnSplit')!.textContent).toBe(said);
    expect(byId('vrBuyLadder')).toBeNull();
  });

  it('with the banner unread no rung is listed above, and the ladder card does not say so', async () => {
    detail = pausedBy('split', openSplit());
    const split = splitRoute(5);
    split.status = 500;
    await mount(split);
    expect(byId('vrLadderOnSplit')!.textContent).toBe('Paused: split 2 for 1, not answered');
    expect(byId('vrBuyLadder')).toBeNull();
  });

  it('without an open split the figures and the ladders are there', async () => {
    detail = pausedBy('split', null);
    await mount(splitRoute(5, SPLIT_NOTHING));
    expect(stat('Value').textContent).not.toContain('—');
    expect(byId('vrBuyLadder')).not.toBeNull();
    expect(byId('vrLadderOnSplit')).toBeNull();
  });

  it.each([
    ['no rung left', { ladder: { ...VR_DETAIL.ladder, buy: [], sell: [] } }, 'vrBuyLadder'],
    ['no cycle yet', { cycle: null }, 'vrLadderNextCycle'],
    ['a buy to make', { books: { ...VR_DETAIL.books, shares: 0 }, buyInstruction: { shares: 100, targetCents: 400_000 } }, 'vrBuyInstruction'],
  ] as const)('a card with no rung out says what it always does, split or not: %s', async (_name, over, testId) => {
    detail = { ...pausedBy('split', openSplit()), ...over };
    await mount();
    expect(byId(testId)).not.toBeNull();
    expect(byId('vrLadderOnSplit')).toBeNull();
  });
});
