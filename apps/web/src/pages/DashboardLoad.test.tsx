// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { DashboardDto, DashboardGroupDto } from '../api.dashboard';
import { DASH, SERVER_ERROR, SOXL, dash, dashReads, mrGroup, vrGroup } from '../testing/dashboard';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { holdNext } from '../testing/holdFetch';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { DashboardPage } = await import('./Dashboard');
const { getToken, setToken } = await import('../api');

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

describe('DashboardPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async () => {
    await act(async () => root.render(d(DashboardPage)));
    await flush();
  };
  const buttonByText = (text: string) => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === text);
    if (!btn) throw new Error(`button [${text}] not found`);
    return btn;
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => q(id)?.textContent;
  const cells = (row: Element | null) => [...row!.querySelectorAll('td')].map((td) => td.textContent ?? '');
  const row = (strategy: string, id: number) => q(`dashRow-${strategy}-${id}`);
  const body = (groups: [DashboardGroupDto, DashboardGroupDto, DashboardGroupDto], closeDate: string | null = '2026-11-25', closesBehind = false): DashboardDto => ({
    today: '2026-11-26', closeDate, closesBehind, groups,
  });

  beforeEach(() => {
    dashReads.n = 0;
    dash.status = 200;
    dash.body = DASH;
    installFetchStub([dash]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a 200 that is not the dashboard shows the error card, not a blank page, and Retry loads a valid answer', async () => {
    dash.body = {};
    await render();
    expect(container.textContent).toContain('Dashboard');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('The request failed (http-200).');
    dash.body = DASH;
    await act(async () => buttonByText('Retry').click());
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain('SOXL main');
  });

  it('a 200 whose groups are not all lists of runs also shows the error card', async () => {
    dash.body = { groups: [{}, {}, {}] };
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('The request failed (http-200).');
    expect(buttonByText('Retry')).toBeTruthy();
  });

  it('a body with only the two older groups shows the error card', async () => {
    dash.body = { ...DASH, groups: [mrGroup, vrGroup] };
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('The request failed (http-200).');
  });

  it('shows a server error and recovers on Retry', async () => {
    dash.status = 500;
    dash.body = {};
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(SERVER_ERROR);
    dash.status = 200;
    dash.body = DASH;
    await act(async () => buttonByText('Retry').click());
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain('SOXL main');
  });

  it('shows the error when the 500 has a plain-text body', async () => {
    globalThis.fetch = (() =>
      Promise.resolve(new Response('Internal Server Error', { status: 500, headers: { 'content-type': 'text/plain' } }))) as unknown as typeof fetch;
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(SERVER_ERROR);
    expect(buttonByText('Retry')).toBeTruthy();
  });

  it('an expired sign-in clears the token and goes to the sign-in page', async () => {
    setToken('stale');
    window.location.hash = '#/dashboard';
    try {
      dash.status = 401;
      dash.body = { error: 'unauthorized' };
      await render();
      expect(getToken()).toBeNull();
      expect(window.location.hash).toBe('#/login');
    } finally {
      setToken(null);
      window.location.hash = '';
    }
  });

  it('shows a spinner while loading', async () => {
    const hold = holdNext('GET', '/api/dashboard');
    await act(async () => root.render(d(DashboardPage)));
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
    hold.release();
    await flush();
    expect(container.querySelector('.animate-pulse')).toBeNull();
    expect(container.textContent).toContain('SOXL main');
  });

  it('Reload reads the dashboard again and keeps the page on screen', async () => {
    await render();
    const before = dashReads.n;
    await act(async () => (q('dashReload') as HTMLButtonElement).click());
    await flush();
    expect(dashReads.n).toBe(before + 1);
    expect(container.textContent).toContain('SOXL main');
    expect(container.querySelector('.animate-pulse')).toBeNull();
  });
});

