// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { DashboardDto, DashboardGroupDto, DashboardRowDto } from '../api.dashboard';
import { DASH, HINT, IB, MALFORMED, MR, SOXL, TQQQ_VR, VR, dash, dashReads, ibGroup, mrGroup, vrGroup } from '../testing/dashboard';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('DashboardPage leftovers', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async () => {
    await act(async () => root.render(d(DashboardPage)));
    await flush();
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => q(id)?.textContent;
  const cells = (row: Element | null) => [...row!.querySelectorAll('td')].map((td) => td.textContent ?? '');
  const row = (strategy: string, id: number) => q(`dashRow-${strategy}-${id}`);
  const reload = () => q('dashReload') as HTMLButtonElement;
  const body = (groups: [DashboardGroupDto, DashboardGroupDto, DashboardGroupDto]): DashboardDto => ({
    today: '2026-11-26', closeDate: '2026-11-25', closesBehind: false, groups,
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

  it('a sub-cent close shows up to four decimals, a whole-cent close stays at two, and an older close is read the same way', async () => {
    const sub: DashboardRowDto = { ...SOXL, close: '361812' };
    const older: DashboardRowDto = { ...TQQQ_VR, close: '714001', closeDate: '2026-11-24', closeMark: 'older' };
    dash.body = body([{ ...mrGroup, runs: [sub] }, { ...vrGroup, runs: [older] }, ibGroup]);
    await render();
    expect(cells(row(MR, 1))[4]).toBe('$36.1812');
    expect(cells(row(VR, 7))[4]).toBe('$71.4001older close (2026-11-24)');
    dash.body = DASH;
    await act(async () => reload().click());
    await flush();
    expect(cells(row(MR, 1))[4]).toBe('$36.18');
  });

  it('Reload shows busy and is disabled while it runs, and is ready again after', async () => {
    await render();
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

  it('Reload is ready again after a reload that failed', async () => {
    await render();
    dash.status = 500;
    dash.body = {};
    await act(async () => reload().click());
    await flush();
    expect(reload().disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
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

  it('a malformed answer is worded, not "The request failed (http-200)"', async () => {
    dash.body = {};
    await render();
    const alert = container.querySelector('[role="alert"]')?.textContent;
    expect(alert).toBe(MALFORMED);
    expect(alert).not.toContain('http-200');
  });

  it('a negative Pool is in the warning tone; a positive one, and a negative cash of another strategy, are not', async () => {
    const negative: DashboardRowDto = { ...TQQQ_VR, cashCents: -1500, valueCents: 1976280 };
    const mrNegative: DashboardRowDto = { ...SOXL, cashCents: -1 };
    dash.body = body([{ ...mrGroup, runs: [mrNegative] }, { ...vrGroup, runs: [negative] }, ibGroup]);
    await render();
    expect(row(VR, 7)!.querySelectorAll('td')[6]!.className).toContain('text-warning');
    expect(cells(row(VR, 7))[6]).toBe('-$15.00');
    expect(row(MR, 1)!.querySelectorAll('td')[6]!.className).not.toContain('text-warning');
    dash.body = DASH;
    await act(async () => reload().click());
    await flush();
    expect(row(VR, 7)!.querySelectorAll('td')[6]!.className).not.toContain('text-warning');
  });

  it('a run whose books cannot be read shows its identity and a worded error, and the total is marked incomplete', async () => {
    const bad: DashboardRowDto = {
      id: 8, name: 'Broken VR', ticker: 'SOXL', status: 'active', shares: 0, close: null, closeDate: null, closeMark: null,
      stockCents: null, cashCents: 0, valueCents: 0, waiting: 0, error: 'books-unreadable',
    };
    dash.body = body([mrGroup, { ...vrGroup, incomplete: true, runs: [TQQQ_VR, bad] }, ibGroup]);
    await render();
    const tr = row(VR, 8)!;
    expect(tr.querySelector('a')?.getAttribute('href')).toBe('#/vr/8');
    expect(tr.querySelector('a')?.textContent).toBe('Broken VR');
    expect(cells(tr).slice(0, 3)).toEqual(['Broken VR', 'SOXL', 'Active']);
    expect(text('dashRowError-value-rebalancing-8')).toBe('The books of this run could not be read. It is not in the total.');
    expect(q('dashRowError-value-rebalancing-8')!.closest('td')!.getAttribute('colspan')).toBe('6');
    expect(text('dashUnreadable-value-rebalancing')).toBe('Incomplete: a run whose books could not be read is not counted.');
    expect(q('dashIncomplete-value-rebalancing')).toBeNull();
    expect(cells(row(VR, 7))[0]).toBe('TQQQ VR');
    expect(q('dashUnreadable-mean-reversion')).toBeNull();
  });

  it('a group with an unreadable run and a missing close shows both notes', async () => {
    const missing: DashboardRowDto = { ...SOXL, close: null, closeDate: null, closeMark: 'missing', stockCents: null, valueCents: 2010510 };
    const bad: DashboardRowDto = { ...TQQQ_VR, id: 9, error: 'books-unreadable', closeMark: null, close: null, closeDate: null, stockCents: null };
    dash.body = body([{ ...mrGroup, incomplete: true, runs: [missing, { ...bad, id: 2 }] }, vrGroup, ibGroup]);
    await render();
    expect(q('dashIncomplete-mean-reversion')).not.toBeNull();
    expect(q('dashUnreadable-mean-reversion')).not.toBeNull();
    expect(q(`dashRowError-${IB}-1`)).toBeNull();
  });
});
