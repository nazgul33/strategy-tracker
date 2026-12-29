// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { buttonByText, byId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { MrRunHost } from '../testing/mrRunHost';
import { RUN, runDetailRoutes } from '../testing/runDetail';
import { SPLIT_DAY, SPLIT_HELD, splitAnswer, splitRoute } from '../testing/runSplits';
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

  const mount = async (split = splitRoute(1, SPLIT_HELD)) => {
    calls = installFetchStub([
      split,
      { method: 'POST', url: '/api/runs/1/split-answers', status: 201, json: { answer: splitAnswer({ runId: 1 }) } },
      ...runDetailRoutes(() => {
        runGets += 1;
        return RUN;
      }),
    ]);
    await act(async () => root.render(d(MrRunHost, { page: MrRunPage, id: 1 })));
    await flush();
  };

  beforeEach(() => {
    runGets = 0;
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
    expect(banner.textContent).toContain('Held for a stock split');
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
});
