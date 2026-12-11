// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { SPLIT_DAY, SPLIT_HELD, SPLIT_NOTHING, splitAnswer, splitRoute } from '../testing/runSplits';
import { VR_DETAIL } from '../testing/vr';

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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('VrRunPage split hold', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let detailGets = 0;

  const mount = async (split = splitRoute(5, SPLIT_HELD)) => {
    calls = installFetchStub([
      split,
      { method: 'POST', url: '/api/runs/5/split-answers', status: 201, json: { answer: splitAnswer({ runId: 5 }) } },
      { url: '/fills', json: [] },
      {
        url: '/api/vr/runs/5',
        get json() {
          detailGets += 1;
          return VR_DETAIL;
        },
      },
    ]);
    await act(async () => root.render(d(VrRunPage, { id: 5 })));
    await flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

  beforeEach(() => {
    detailGets = 0;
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
    expect(banner.textContent).toContain('Held for a stock split');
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
});
