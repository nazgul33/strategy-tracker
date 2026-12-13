// The Vision review page of Value Rebalancing: the same page as mean reversion's and Infinite Buying's, over `?strategy=vr`.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from './testing/fetchStub';
import { EDITED, entry, summary } from './testing/visionReview';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { App } = await import('./App');
const { setToken } = await import('./api');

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
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}

describe('App: the Vision review page of VR', () => {
  let container: HTMLDivElement | undefined;
  let root: ReturnType<typeof createRoot> | undefined;
  let requested: string[];

  beforeEach(() => {
    requested = [];
    installFetchStub([
      { url: '/api/vision-reviews/summary', json: summary({ calls: 7 }) },
      { url: '/api/vision-reviews?strategy=vr', json: { entries: [entry(9, [EDITED], 'SOXL')] } },
    ]);
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      requested.push(String(input));
      return stubbed(input, init);
    }) as typeof fetch;
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    restoreFetch();
    setToken(null);
    window.location.hash = '';
  });

  it('#/vr/vision-review renders the shared page', async () => {
    window.location.hash = '#/vr/vision-review';
    setToken('test-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const mounted = root;
    await act(async () => mounted.render(d(App)));
    await flush();
    expect(document.querySelector('[data-testid="notAvailable"]')).toBeNull();
    expect(document.querySelector('h1')?.textContent).toBe('Vision review');
    expect(document.querySelector('[data-capture="9"] a[href="#/vr/7"]')).not.toBeNull();
    expect(document.querySelector('[data-stat="calls"] [data-value]')?.textContent).toBe('7');
    expect(requested).toContain('/api/vision-reviews/summary?strategy=vr&days=30');
    expect(requested).toContain('/api/vision-reviews?strategy=vr');
    const current = (selector: string) =>
      [...document.querySelectorAll(`${selector} a`)].filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent);
    expect(current('[data-testid="topnav"]')).toEqual(['VR']);
    expect(current('[data-testid="subnav"]')).toEqual(['Vision review']);
  });
});
