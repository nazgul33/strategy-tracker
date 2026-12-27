// VR and landing routes of the app shell. Kept apart from App.test.tsx, which is near the size limit.
// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from './testing/fetchStub';
import { flush } from './testing/flush';
import { elementByTestId, setInputValue } from './testing/dom';
import { VR_APP_ROUTES } from './testing/vr';
import { imageFile, pickFiles, stubUploads } from './testing/upload';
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

const nav = (href: string) => document.querySelector(`[data-testid="topnav"] a[href="${href}"]`)!;

const EMPTY_GROUP = { totalCents: 0, incomplete: false, olderClose: false, runs: [] };
const EMPTY_DASH = {
  today: '2026-11-26',
  closeDate: null,
  groups: [{ strategy: 'mean-reversion', ...EMPTY_GROUP }, { strategy: 'value-rebalancing', ...EMPTY_GROUP }],
};

describe('App VR routes', () => {
  let container: HTMLDivElement | undefined;
  let root: ReturnType<typeof createRoot> | undefined;

  async function open(hash: string) {
    window.location.hash = hash;
    setToken('test-token');
    container = document.createElement('div');
    document.body.appendChild(container);
    const mounted = createRoot(container);
    root = mounted;
    await act(async () => mounted.render(d(App)));
    await flush();
  }

  beforeEach(() => {
    root = undefined;
    container = undefined;
    installFetchStub([
      { method: 'POST', url: '/api/login', json: { token: 'new-token' } },
      { url: '/api/dashboard', json: EMPTY_DASH },
      { url: '/notifications', json: { entries: [], nextBefore: null } },
      { url: '/api/vision-reviews/summary', json: summary({ calls: 7 }) },
      { url: '/api/vision-reviews?strategy=vr', json: { entries: [entry(9, [EDITED], 'SOXL')] } },
      ...VR_APP_ROUTES,
    ]);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    restoreFetch();
    setToken(null);
    window.location.hash = '';
  });

  it('#/vr lists the VR runs with the VR nav item active', async () => {
    await open('#/vr');
    expect(document.body.textContent).toContain('TQQQ lump sum');
    expect(nav('#/vr').textContent).toBe('VR');
    expect(nav('#/vr').classList.contains('bg-muted')).toBe(true);
    expect(nav('#/mr').classList.contains('bg-muted')).toBe(false);
  });

  it('navigating from #/vr/1 to #/vr/2 remounts the page', async () => {
    await open('#/vr/1');
    const first = document.querySelector('[data-testid="vr-run-page"]')!;
    expect(first.getAttribute('data-run-id')).toBe('1');
    await act(async () => {
      window.location.hash = '#/vr/2';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
    const second = document.querySelector('[data-testid="vr-run-page"]')!;
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(second.getAttribute('data-run-id')).toBe('2');
  });

  it('going from #/vr/1 to #/vr/1?tab=pending remounts on the Pending tab', async () => {
    await open('#/vr/1');
    const first = document.querySelector('[data-testid="vr-run-page"]')!;
    expect(document.querySelector('[data-testid="vrFillsPanel"]')).not.toBeNull();
    await act(async () => {
      window.location.hash = '#/vr/1?tab=pending';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
    expect(first.isConnected).toBe(false);
    expect(document.querySelector('[data-testid="vrPendingPanel"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="vrFillsPanel"]')).toBeNull();
  });

  it('the result link to the open address closes the dialog and shows Pending on the same page', async () => {
    await open('#/vr/1?tab=pending');
    stubUploads([{ json: { events: [{ type: 'vr-outcome', runId: 1, ticker: 'TQQQ', outcome: { waiting: 2, dropped: 0, possibleDuplicates: 0 } }] } }]);
    const first = document.querySelector('[data-testid="vr-run-page"]')!;
    await act(async () => (elementByTestId('uploadScreenshot') as HTMLButtonElement).click());
    await flush();
    await pickFiles(act, [imageFile('vr-1.png')]);
    await act(async () => (elementByTestId('uploadSubmit') as HTMLButtonElement).click());
    await flush();
    const link = document.querySelector('[data-upload-result] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('#/vr/1?tab=pending');
    await act(async () => link.click());
    await flush();
    expect(document.querySelector('[data-testid="uploadSubmit"]')).toBeNull();
    expect(document.querySelector('[data-testid="vrPendingPanel"]')).not.toBeNull();
    expect(first.isConnected).toBe(true);
  });

  it('#/vr/vision-review renders the shared page over the VR routes', async () => {
    const requested: string[] = [];
    const stubbed = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      requested.push(String(input));
      return stubbed(input, init);
    }) as typeof fetch;
    await open('#/vr/vision-review');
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

  it('#/mr opens the mean reversion runs list', async () => {
    await open('#/mr');
    expect(document.querySelector('[data-testid="dashboard-page"]')).toBeNull();
    expect(document.querySelector('h1')?.textContent).toBe('MR runs');
    expect(nav('#/mr').classList.contains('bg-muted')).toBe(true);
    expect(document.querySelectorAll('[data-testid="topnav"] a')[1]!.getAttribute('href')).toBe('#/mr');
  });

  it('a successful sign-in lands on the Dashboard', async () => {
    await open('#/login');
    await act(async () => setInputValue(document.querySelector('input[type="password"]') as HTMLInputElement, 'pw'));
    await act(async () => {
      document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(window.location.hash).toBe('#/dashboard');
  });
});
