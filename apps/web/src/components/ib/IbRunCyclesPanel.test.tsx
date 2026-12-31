// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_RUN_CYCLES, IB_RUN_DAYS } from '../../testing/ibCycles';
import { IB_LATER_SPLIT } from '../../testing/ibEntries';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunCyclesPanel } = await import('./IbRunCyclesPanel');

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

const list = { url: '/api/ib/runs/5/cycles', status: 200, json: IB_RUN_CYCLES as unknown };
const days = { url: '/days?', status: 200, json: { days: IB_RUN_DAYS, total: 29 } as unknown };

describe('IbRunCyclesPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let urls: string[];
  let status: 'active' | 'paused' | 'closed' = 'active';

  const mount = async () => {
    urls = [];
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbRunCyclesPanel, { runId: 5, status, onOpenPending: () => {} })));
    await h.flush();
  };
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const cells = (id: string) => [...q(id)!.querySelectorAll('td')].map((c) => c.textContent);

  beforeEach(async () => {
    status = 'active';
    list.status = 200;
    list.json = IB_RUN_CYCLES;
    installFetchStub([days, list]);
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      return stub(input, init);
    }) as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists the cycles newest first; the running one is open with its days read (offset 0, limit 10); Result and % are "—" for it', () => {
    expect(urls).toEqual(['/api/ib/runs/5/cycles', '/api/ib/runs/5/cycles/3/days?offset=0&limit=10']);
    expect([...container.querySelectorAll('[data-testid^="ibRunCycle-"]')].map((tr) => tr.getAttribute('data-testid'))).toEqual([
      'ibRunCycle-3',
      'ibRunCycle-2',
      'ibRunCycle-1',
    ]);
    expect(cells('ibRunCycle-3')).toEqual(['3 running', '2026-10-21', '—', '29', '$10,000.00', '6.214', '–', '$4.10', '—', '—']);
    expect(q('ibRunCycleDays-3')).not.toBeNull();
    expect(q('ibRunCycleDays-2')).toBeNull();
    expect(q('ibRunCycleLine-3')!.textContent).toBe('Surplus $0.00 · 20 splits · volatility 20% · fee 0.070%');
  });

  it('a closed run\'s last cycle is badged closed, not running', async () => {
    status = 'closed';
    await mount();
    expect(cells('ibRunCycle-3')[0]).toBe('3 closed');
    expect(cells('ibRunCycle-2')[0]).toBe('2');
  });

  it('a closed run\'s last cycle that the server reads as ended has no badge, its result and its end date', async () => {
    status = 'closed';
    list.json = [{ ...IB_RUN_CYCLES[0]!, ended: true, endDate: '2026-12-09', realizedCents: -90_000 }, IB_RUN_CYCLES[1], IB_RUN_CYCLES[2]];
    await mount();
    expect(cells('ibRunCycle-3').slice(0, 3)).toEqual(['3', '2026-10-21', '2026-12-09']);
    expect(cells('ibRunCycle-3').at(-2)).toBe('-$900.00');
    expect(q('ibRunCycleDays-3')).toBeNull();
  });

  it('an ended cycle shows its result and percent, and its later-splits remark in the cycle line when opened', async () => {
    expect(cells('ibRunCycle-2').slice(-2)).toEqual(['+$1,033.15', '+10.3%']);
    list.json = [IB_RUN_CYCLES[0], { ...IB_RUN_CYCLES[1]!, laterSplits: [IB_LATER_SPLIT] }];
    await mount();
    await act(async () => (q('ibRunCycle-2') as HTMLElement).click());
    await h.flush();
    expect(urls.at(-1)).toBe('/api/ib/runs/5/cycles/2/days?offset=0&limit=10');
    expect(q('ibRunCycleLine-2')!.textContent).toContain('The stock split 2-for-1 on 2026-12-05, after this cycle.');
  });

  it('the day row has the Sent column: the moments of the parts, each once', () => {
    const heads = [...q('ibRunCycleDays-3')!.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(heads).toEqual(['Day', 'Mode', 'T', 'Reference', 'Close', 'Sent', 'Filled', 'Shares', 'Average price', 'Cash']);
    expect(cells('ibRunDay-2026-12-01').slice(5, 7)).toEqual(['04:30 ET · 11:00 ET', 'assumed bought 6']);
    expect(cells('ibRunDay-2026-11-30').slice(5, 7)).toEqual(['04:30 ET', 'booked bought 6']);
    expect(cells('ibRunDay-2026-12-02').slice(4, 7)).toEqual(['—', '04:30 ET', 'not counted yet']);
  });

  it('a cancelled day says so in the Sent column, and its booked fill shows as any day\'s', async () => {
    days.json = { days: [{ ...IB_RUN_DAYS[2]!, cancelled: true }], total: 1 };
    await mount();
    expect(cells('ibRunDay-2026-11-30').slice(5, 7)).toEqual(['04:30 ET · cancelled', 'booked bought 6']);
    days.json = { days: IB_RUN_DAYS, total: 29 };
  });

  it('a cancelled day with no booked fill says that no fill is booked', async () => {
    const day = IB_RUN_DAYS[2]!;
    days.json = { days: [{ ...day, cancelled: true, filled: { ...day.filled, booked: null } }], total: 1 };
    await mount();
    expect(cells('ibRunDay-2026-11-30').slice(5, 7)).toEqual(['04:30 ET · cancelled', 'no fill booked']);
    days.json = { days: IB_RUN_DAYS, total: 29 };
  });

  it('opening a day reads its detail', async () => {
    restoreFetch(); // the beforeEach stub is replaced, so afterEach restores the real fetch, not the first stub
    installFetchStub([
      { url: '/cycles/3/days/2026-11-30', json: { date: '2026-11-30', cycleSeq: 3, rows: [], headId: null, assumed: null, open: false, fills: [], notCountedYet: false, fixed: null } },
      days,
      list,
    ]);
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(String(input));
      return stub(input, init);
    }) as typeof fetch;
    urls.length = 0;
    await act(async () => (q('ibRunDay-2026-11-30') as HTMLElement).click());
    await h.flush();
    expect(urls).toEqual(['/api/ib/runs/5/cycles/3/days/2026-11-30']);
    expect(q('ibRunDayDetail-2026-11-30')).not.toBeNull();
  });

  it('no cycle: "No cycles yet."', async () => {
    list.json = [];
    await mount();
    expect(container.textContent).toContain('No cycles yet.');
    expect(container.querySelector('table')).toBeNull();
  });

  it('shows the error with Retry', async () => {
    list.status = 500;
    list.json = { error: 'boom' };
    await mount();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    list.status = 200;
    list.json = IB_RUN_CYCLES;
    await h.click('Retry');
    expect(container.querySelectorAll('[data-testid^="ibRunCycle-"]')).toHaveLength(3);
  });
});
