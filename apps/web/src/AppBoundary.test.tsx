// A render error in a page shows the worded card under the menu; the menu stays and the next address clears the card.
// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { DASH, SOXL, mrGroup, vrGroup, ibGroup } from './testing/dashboard';
import { installFetchStub, restoreFetch } from './testing/fetchStub';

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

// A name that is an object passes the dashboard's shape check and throws while the row renders.
const BROKEN = { ...DASH, groups: [{ ...mrGroup, runs: [{ ...SOXL, name: { not: 'a string' } }] }, vrGroup, ibGroup] };

describe('App error boundary', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const realError = console.error;

  beforeEach(async () => {
    console.error = () => {};
    installFetchStub([
      { url: '/api/dashboard', json: BROKEN },
      { url: '/api/settings', json: { visionBaseUrl: '', visionModel: '', hasVisionApiKey: false, barTickers: [], digestLang: 'en', defaultCostPpm: 3_000 } },
      { url: '/notifications', json: { entries: [], nextBefore: null } },
    ]);
    setToken('test-token');
    window.location.hash = '#/dashboard';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(App)));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    setToken(null);
    window.location.hash = '';
    console.error = realError;
  });

  it('a page that throws while rendering shows the worded card and Reload page, and the menu stays', async () => {
    const card = container.querySelector('[data-testid="pageError"]')!;
    expect(card.textContent).toContain('Something went wrong on this page.');
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toContain('Reload page');
    expect([...container.querySelectorAll('[data-testid="topnav"] a')].map((a) => a.textContent)).toEqual(['Dashboard', 'MR', 'VR', 'IB', 'Settings']);
    expect(container.querySelector('[data-testid="dashboard-page"]')).toBeNull();
  });

  it('going to another address clears the card and shows that page', async () => {
    await act(async () => {
      window.location.hash = '#/settings';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
    expect(container.querySelector('[data-testid="pageError"]')).toBeNull();
    expect(container.querySelector('[data-testid="visionBaseUrl"]')).not.toBeNull();
  });

  it('a page that throws again after the address changes shows the card again', async () => {
    await act(async () => {
      window.location.hash = '#/settings';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
    await act(async () => {
      window.location.hash = '#/dashboard';
      window.dispatchEvent(new window.Event('hashchange'));
    });
    await flush();
    expect(container.querySelector('[data-testid="pageError"]')).not.toBeNull();
  });
});
