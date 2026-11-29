// IB routes of the app shell. Kept apart from App.test.tsx, which is near the size limit.
// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from './testing/fetchStub';
import { IB_APP_ROUTES } from './testing/ib';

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
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const EMPTY_GROUP = { totalCents: 0, incomplete: false, olderClose: false, runs: [] };
const EMPTY_DASH = {
  today: '2026-11-29',
  closeDate: null,
  groups: [{ strategy: 'mean-reversion', ...EMPTY_GROUP }, { strategy: 'value-rebalancing', ...EMPTY_GROUP }],
};

describe('App IB routes', () => {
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
    installFetchStub([{ url: '/api/dashboard', json: EMPTY_DASH }, ...IB_APP_ROUTES]);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    restoreFetch();
    setToken(null);
    window.location.hash = '';
  });

  const nav = (href: string) => document.querySelector(`[data-testid="topnav"] a[href="${href}"]`)!;

  it('#/ib lists the IB runs with the IB nav item active', async () => {
    await open('#/ib');
    expect(document.body.textContent).toContain('SOXL infinite');
    expect(document.querySelector('h1')?.textContent).toBe('IB runs');
    expect(nav('#/ib').textContent).toBe('IB');
    expect(nav('#/ib').classList.contains('bg-muted')).toBe(true);
    expect(nav('#/vr').classList.contains('bg-muted')).toBe(false);
    expect(nav('#/mr').classList.contains('bg-muted')).toBe(false);
  });

  it('puts the IB nav item right after VR', async () => {
    await open('#/ib');
    const hrefs = [...document.querySelectorAll('[data-testid="topnav"] a')].map((a) => a.getAttribute('href'));
    expect(hrefs.indexOf('#/ib')).toBe(hrefs.indexOf('#/vr') + 1);
  });

  it('#/ib/1 opens the IB run page with the IB nav item active', async () => {
    await open('#/ib/1');
    expect(document.querySelector('[data-testid="ib-run-page"]')?.getAttribute('data-run-id')).toBe('1');
    expect(nav('#/ib').classList.contains('bg-muted')).toBe(true);
  });

  it('navigating from #/ib/1 to #/ib/2 remounts the page', async () => {
    await open('#/ib/1');
    const first = document.querySelector('[data-testid="ib-run-page"]')!;
    expect(first.getAttribute('data-run-id')).toBe('1');
    await act(async () => {
      window.location.hash = '#/ib/2';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
    const second = document.querySelector('[data-testid="ib-run-page"]')!;
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(second.getAttribute('data-run-id')).toBe('2');
  });

  it('a malformed IB route opens the Dashboard with its top item highlighted and no second row', async () => {
    await open('#/ib/abc');
    expect(window.location.hash).toBe('#/dashboard');
    expect(document.querySelector('[data-testid="ib-run-page"]')).toBeNull();
    expect(document.body.textContent).not.toContain('SOXL infinite');
    expect(document.querySelector('[data-testid="dashboard-page"]')).not.toBeNull();
    expect(nav('#/dashboard').classList.contains('bg-muted')).toBe(true);
    expect(nav('#/ib').classList.contains('bg-muted')).toBe(false);
    expect(document.querySelector('[data-testid="subnav"]')).toBeNull();
  });
});
