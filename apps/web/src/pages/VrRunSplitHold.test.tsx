// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer, splitRoute } from '../testing/runSplits';
import { openSplit, TODAY_SENT } from '../testing/splitPause';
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
});
