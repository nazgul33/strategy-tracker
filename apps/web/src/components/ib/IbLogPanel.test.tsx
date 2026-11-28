// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLogDto } from '../../api.ib.types';
import { elementByTestId } from '../../testing/dom';
import { IB_LOG, ibLog } from '../../testing/ib';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { Route } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbLogPanel } = await import('./IbLogPanel');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const entry = (id: number, over: Partial<IbLogDto> = {}): IbLogDto => ibLog({ id, ...over });
const PAGE1 = {
  nextBefore: 17,
  entries: [
    entry(21),
    entry(20, {
      tradeDate: '2026-12-07',
      kind: 'resend',
      createdAt: '2026-12-07 09:15:00',
      state: { ...IB_LOG.state, kind: 'reverse', reverseDay: 2, t: '32.810' },
    }),
    entry(19, { tradeDate: '2026-12-04', kind: 'skipped', createdAt: '2026-12-04 04:30:00', orders: [], explain: [] }),
    entry(18, { tradeDate: '2026-12-03', kind: 'provisional', createdAt: '2026-12-02 20:00:00' }),
    entry(17, { tradeDate: '2026-12-02', kind: 'paused', createdAt: '2026-12-02 04:30:00', orders: [], explain: [] }),
  ],
};
const PAGE2 = { nextBefore: null, entries: [entry(16, { tradeDate: '2026-12-01', createdAt: '2026-12-01 04:30:00' })] };

describe('IbLogPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let urls: string[];
  let first: Route;

  const rows = () => [...container.querySelectorAll('tbody tr[data-testid^="ibLogRow-"]')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));
  const status = () => container.querySelector('[data-testid="ibLogPageStatus"]')?.textContent;
  const next = () => h.button('Next');
  const prev = () => h.button('Previous');
  const sizeSelect = () => container.querySelector('nav select') as HTMLSelectElement;

  beforeEach(async () => {
    urls = [];
    first = { url: '/log', json: PAGE1 };
    installFetchStub([
      { url: '/log/21/check', json: { same: true, fields: [], ordersChanged: false, now: IB_LOG.state } },
      { url: 'before=17&limit=5', json: PAGE2 },
      first,
    ]);
    const spy = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      return spy(input, init);
    }) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbLogPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => {} })));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('asks for the newest five and words each kind with its date, time, mode and T', () => {
    expect(urls[0]).toBe('/api/ib/runs/5/log?limit=5');
    expect(rows()).toEqual([
      ['2026-12-08', 'Morning orders (04:30)', '2026-12-08 08:30', 'First half', '1.000', 'Open'],
      ['2026-12-07', 'From the run page (resent or saved)', '2026-12-07 09:15', 'Reverse day 2', '32.810', 'Open'],
      ['2026-12-04', 'Skipped: no orders', '2026-12-04 04:30', 'First half', '1.000', 'Open'],
      ['2026-12-03', 'Provisional view', '2026-12-02 20:00', 'First half', '1.000', 'Open'],
      ['2026-12-02', 'Paused', '2026-12-02 04:30', 'First half', '1.000', 'Open'],
    ]);
  });

  it('pages by the cursor: next asks before the last id, previous goes back to the newest', async () => {
    expect(status()).toBe('Page 1');
    expect((prev() as HTMLButtonElement).disabled).toBe(true);
    await h.click('Next');
    expect(urls.at(-1)).toBe('/api/ib/runs/5/log?before=17&limit=5');
    expect(status()).toBe('Page 2');
    expect(rows().map((r) => r[0])).toEqual(['2026-12-01']);
    expect((next() as HTMLButtonElement).disabled).toBe(true);
    await h.click('Previous');
    expect(status()).toBe('Page 1');
    expect(urls.at(-1)).toBe('/api/ib/runs/5/log?limit=5');
    expect(rows()).toHaveLength(5);
  });

  it('starts again from the newest when the page size changes', async () => {
    await h.click('Next');
    expect(status()).toBe('Page 2');
    await act(async () => {
      sizeSelect().value = '10';
      sizeSelect().dispatchEvent(new Event('change', { bubbles: true }));
    });
    await h.flush();
    expect(urls.at(-1)).toBe('/api/ib/runs/5/log?limit=10');
    expect(status()).toBe('Page 1');
    expect([...sizeSelect().options].map((o) => o.value)).toEqual(['5', '10', '20']);
  });

  it('hides the pager when everything fits on the first page', async () => {
    first.json = { nextBefore: null, entries: [entry(21)] };
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbLogPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => {} })));
    await h.flush();
    expect(container.querySelector('nav')).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it('opens one entry under its row and closes it again', async () => {
    expect(document.querySelector('[data-testid="ibLogEntry"]')).toBeNull();
    await h.clickId('ibLogOpen-21');
    expect(elementByTestId('ibLogEntry')).not.toBeNull();
    await h.clickId('ibLogOpen-20');
    expect(document.querySelectorAll('[data-testid="ibLogEntry"]')).toHaveLength(1);
    expect(elementByTestId('ibLogEntry').getAttribute('data-log-id')).toBe('20');
    await h.clickId('ibLogOpen-20');
    expect(document.querySelector('[data-testid="ibLogEntry"]')).toBeNull();
  });

  it('shows an empty note', async () => {
    first.json = { nextBefore: null, entries: [] };
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbLogPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => {} })));
    await h.flush();
    expect(container.textContent).toContain('The daily log is empty.');
    expect(container.querySelector('table')).toBeNull();
  });

  it('shows the error with Retry', async () => {
    first.json = { error: 'boom' };
    (first as { status?: number }).status = 500;
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbLogPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => {} })));
    await h.flush();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    (first as { status?: number }).status = 200;
    first.json = PAGE1;
    await h.click('Retry');
    expect(rows()).toHaveLength(5);
  });
});
