// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { DASH, HINT, MALFORMED, SERVER_ERROR, dash, dashReads } from '../testing/dashboard';
import { buttonByText } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { flush } from '../testing/flush';
import { holdNext } from '../testing/holdFetch';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { DashboardPage } = await import('./Dashboard');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('DashboardPage loading', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async () => {
    await act(async () => root.render(d(DashboardPage)));
    await flush();
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => q(id)?.textContent;
  const reload = () => q('dashReload') as HTMLButtonElement;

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

  const failures: Array<[string, number, string]> = [
    ['a 200 that is not the dashboard shows the error card, not a blank page', 200, MALFORMED],
    ['shows a server error', 500, SERVER_ERROR],
  ];
  for (const [name, status, message] of failures) {
    it(`${name}, and Retry loads a valid answer`, async () => {
      dash.status = status;
      dash.body = {};
      await render();
      expect(container.textContent).toContain('Dashboard');
      expect(container.querySelector('[role="alert"]')?.textContent).toBe(message);
      dash.status = 200;
      dash.body = DASH;
      await act(async () => buttonByText('Retry').click());
      await flush();
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(container.textContent).toContain('SOXL main');
    });
  }

  it('shows a spinner while loading; Reload shows busy and is disabled while it runs, with the rows kept', async () => {
    const first = holdNext('GET', '/api/dashboard');
    await act(async () => root.render(d(DashboardPage)));
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
    expect(container.querySelector('table')).toBeNull();
    first.release();
    await flush();
    expect(container.querySelector('.animate-pulse')).toBeNull();
    expect(container.textContent).toContain('SOXL main');
    expect(reload().disabled).toBe(false);
    expect(reload().textContent).toBe('Reload');
    const hold = holdNext('GET', '/api/dashboard');
    await act(async () => reload().click());
    expect(reload().disabled).toBe(true);
    expect(reload().textContent).toBe('…');
    expect(container.textContent).toContain('SOXL main');
    hold.release();
    await flush();
    expect(reload().disabled).toBe(false);
    expect(reload().textContent).toBe('Reload');
  });

  it('after a failed reload the old closes date, behind note and hint are gone, and come back with the next good read', async () => {
    dash.body = { ...DASH, closesBehind: true };
    await render();
    expect(text('dashClosesOf')).toBe('closes of 2026-11-25');
    expect(text('dashClosesHint')).toBe(HINT);
    dash.status = 500;
    dash.body = {};
    await act(async () => reload().click());
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(q('dashClosesOf')).toBeNull();
    expect(q('dashClosesBehind')).toBeNull();
    expect(q('dashClosesHint')).toBeNull();
    dash.status = 200;
    dash.body = DASH;
    await act(async () => reload().click());
    await flush();
    expect(text('dashClosesOf')).toBe('closes of 2026-11-25');
  });
});
