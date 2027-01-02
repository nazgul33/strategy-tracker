// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDayDetailDto, IbRunDayFilledDto } from '../../api.ib.cycles.types';
import type { IbFillDto } from '../../api.ib.types';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_ORDERS, ibLog } from '../../testing/ib';
import { IB_RUN_DAY_DETAIL } from '../../testing/ibCycles';
import { IB_FILLS } from '../../testing/ibEntries';
import { ibFixed } from '../../testing/ibOrdersPanel';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunDayDetail } = await import('./IbRunDayDetail');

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

const route = { url: '/api/ib/runs/5/cycles/3/days/2026-12-01', status: 200, json: IB_RUN_DAY_DETAIL as unknown };
const CHECK = { url: '/log/32/check', json: { same: true, fields: [], ordersChanged: false, now: IB_RUN_DAY_DETAIL.rows[1]!.state } };

describe('IbRunDayDetail', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let urls: string[];
  let opened: number;

  const mount = async (detail: IbRunDayDetailDto = IB_RUN_DAY_DETAIL, early: IbRunDayFilledDto['early'] = null) => {
    route.json = detail;
    urls = [];
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbRunDayDetail, { runId: 5, seq: 3, date: '2026-12-01', early, onOpenPending: () => void (opened += 1) })));
    await h.flush();
  };
  const entries = () => [...container.querySelectorAll('[data-testid="ibLogEntry"]')].map((e) => e.getAttribute('data-log-id'));
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);

  beforeEach(async () => {
    opened = 0;
    route.status = 200;
    installFetchStub([CHECK, route]);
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

  it('shows the head row, its time with the orders it replaced, and a link that shows the earlier row', async () => {
    expect(urls).toEqual(['/api/ib/runs/5/cycles/3/days/2026-12-01']);
    expect(q('ibRunDayHead')!.textContent).toBe('Sent 11:00 ET (replaced the 04:30 ET orders)');
    expect(entries()).toEqual(['32']);
    expect(h.button('show the 04:30 ET row')).toBeTruthy();
    await h.click('show the 04:30 ET row');
    expect(entries()).toEqual(['32', '31']);
    expect(h.button('hide the earlier rows')).toBeTruthy();
    await h.click('hide the earlier rows');
    expect(entries()).toEqual(['32']);
  });

  it('a repeated message with the same orders replaced nothing: each row is titled with its time alone', async () => {
    const [first, second] = IB_RUN_DAY_DETAIL.rows as [IbRunDayDetailDto['rows'][number], IbRunDayDetailDto['rows'][number]];
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [{ ...first, orders: second.orders.map((o) => ({ ...o })) }, second] });
    expect(q('ibRunDayHead')!.textContent).toBe('Sent 11:00 ET');
    await h.click('show the 04:30 ET row');
    expect(q('ibRunDayRowTitle-31')!.textContent).toBe('Sent 04:30 ET');
  });

  it('a day sent twice with other orders says which were replaced', async () => {
    const [first, second] = IB_RUN_DAY_DETAIL.rows as [IbRunDayDetailDto['rows'][number], IbRunDayDetailDto['rows'][number]];
    // Only one share count differs.
    const other = second.orders.map((o, i) => (i === 0 ? { ...o, shares: o.shares + 1 } : o));
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [{ ...first, orders: second.orders }, { ...second, orders: other, at: '2026-12-01T15:12:00.000Z' }] });
    expect(q('ibRunDayHead')!.textContent).toBe('Sent 10:12 ET (replaced the 04:30 ET orders)');
  });

  it('says how many earlier rows there are when there are several', async () => {
    const third = { ...IB_RUN_DAY_DETAIL.rows[0]!, id: 33, kind: 'resend' as const, at: '2026-12-01T17:00:00.000Z' };
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [...IB_RUN_DAY_DETAIL.rows, third], headId: 33 });
    expect(q('ibRunDayHead')!.textContent).toBe('Sent 12:00 ET (replaced the 11:00 ET orders)');
    expect(h.button('show the 2 earlier rows')).toBeTruthy();
  });

  it('a row written after the head is a later row, shown on its own and not under the earlier link', async () => {
    const provisional = { ...IB_RUN_DAY_DETAIL.rows[0]!, id: 33, kind: 'provisional' as const, at: '2026-12-01T17:00:00.000Z' };
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [...IB_RUN_DAY_DETAIL.rows, provisional] });
    expect(q('ibRunDayHead')!.textContent).toBe('Sent 11:00 ET (replaced the 04:30 ET orders)');
    expect(entries()).toEqual(['32', '33']);
    expect(q('ibRunDayRowTitle-33')!.textContent).toBe('Provisional view 12:00 ET');
    expect(h.button('show the 04:30 ET row')).toBeTruthy();
    await h.click('show the 04:30 ET row');
    expect(entries()).toEqual(['32', '33', '31']);
    expect(q('ibRunDayRowTitle-31')!.textContent).toBe('Sent 04:30 ET');
    await h.click('hide the earlier rows');
    expect(entries()).toEqual(['32', '33']);
  });

  it('a head row that was only sent once has no "replaced" and no link when it is the only row', async () => {
    const only = IB_RUN_DAY_DETAIL.rows[0]!;
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [only], headId: only.id, assumed: null, open: false });
    expect(q('ibRunDayHead')!.textContent).toBe('Sent 04:30 ET');
    expect(container.querySelector('[data-testid="ibRunDayEarlier"]')).toBeNull();
  });

  it('a day cancelled after its orders went out says when they were sent and why they were cancelled', async () => {
    const parts = ibFixed().parts;
    const causes = [
      [{ cause: 'split', splitOn: '2026-12-01' }, 'Sent 11:00 ET, then cancelled after a stock split or a price move like one.'],
      [{ cause: 'pause' }, 'Sent 11:00 ET, then cancelled when you paused the run.'],
    ] as const;
    for (const [cancelled, head] of causes) {
      await mount({ ...IB_RUN_DAY_DETAIL, fixed: ibFixed({ date: '2026-12-01', parts, cancelled }) });
      expect(q('ibRunDayHead')!.textContent, cancelled.cause).toBe(head);
    }
  });

  it('a cancelled day with no part keeps its head and adds "cancelled"', async () => {
    await mount({ ...IB_RUN_DAY_DETAIL, fixed: ibFixed({ date: '2026-12-01', parts: [], cancelled: { cause: 'pause' } }) });
    expect(q('ibRunDayHead')!.textContent).toBe('Sent 11:00 ET (replaced the 04:30 ET orders) · cancelled');
  });

  it('a head row that sent nothing is worded by its kind', async () => {
    const skipped = { ...IB_RUN_DAY_DETAIL.rows[0]!, id: 40, kind: 'skipped' as const, orders: [], explain: [] };
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [skipped], headId: 40, assumed: null, open: false });
    expect(q('ibRunDayHead')!.textContent).toBe('Skipped: no orders');
  });

  it('an open assumed day shows the orders with their outcomes and the line that sends the owner to the Pending tab', async () => {
    expect(container.querySelectorAll('[data-testid="ibAssumedRow"], [data-testid="ibAssumedFold"]').length).toBeGreaterThan(0);
    expect(container.querySelector('[data-testid="ibLogOrders"]')).toBeNull();
    expect(container.textContent).toContain('Orders and what happened');
    await h.click('Settle this day on the Pending tab.');
    expect(opened).toBe(1);
  });

  it('a settled day shows the logged orders and the booked fills under them, and no settle line', async () => {
    const fill = { ...IB_FILLS[0]!, filledOn: '2026-12-01' };
    await mount({ ...IB_RUN_DAY_DETAIL, assumed: null, open: false, fills: [fill] });
    expect(container.querySelector('[data-testid="ibAssumedRow"]')).toBeNull();
    expect(container.querySelectorAll('[data-testid="ibLogOrders"] tbody tr')).toHaveLength(IB_ORDERS.length);
    expect(container.textContent).toContain('Booked fills');
    const rows = [...elementByTestId('ibRunDayFills').querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('$71.80');
    expect(container.textContent).not.toContain('Settle this day');
  });

  it('a flagged assumed day shows the logged orders and its flag', async () => {
    await mount({ ...IB_RUN_DAY_DETAIL, assumed: { ...IB_RUN_DAY_DETAIL.assumed!, flag: 'misfit', rows: [] }, open: true });
    expect(container.querySelector('[data-testid="ibAssumedRow"]')).toBeNull();
    expect(container.querySelector('[data-testid="ibLogOrders"]')).not.toBeNull();
    expect(q('ibRunDayFlag')!.textContent).toContain('The books cannot carry what the close implies');
  });

  it('a no-close day whose take-profit counts says so in its flag, and a plain no-close day does not', async () => {
    const noClose = { ...IB_RUN_DAY_DETAIL, assumed: { ...IB_RUN_DAY_DETAIL.assumed!, flag: 'no-close' as const, rows: [] }, open: true };
    await mount(noClose, { shares: 75, seen: { by: 'candle', at: '2026-12-01T15:00:00.000Z', session: 'regular' } });
    expect(q('ibRunDayFlag')!.textContent).toBe(
      "No close is stored for that day. Only its take-profit is assumed filled (its price was reached in the half hour from 10:00 ET, regular session); book that day's fills.",
    );
    await mount(noClose);
    expect(q('ibRunDayFlag')!.textContent).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
  });

  it('the check button is on a checkable row only', async () => {
    expect(q('ibLogCheck')).not.toBeNull();
    await h.clickId('ibLogCheck');
    expect(urls.at(-1)).toBe('/api/ib/runs/5/log/32/check');
    const row = ibLog({ ...IB_RUN_DAY_DETAIL.rows[1]!, checkable: false });
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [{ ...row, at: IB_RUN_DAY_DETAIL.rows[1]!.at }] });
    expect(q('ibLogCheck')).toBeNull();
    expect(q('ibLogNotCheckable')).not.toBeNull();
  });

  it('a day with fills and no row shows the fills only', async () => {
    const fill = { ...IB_FILLS[0]!, filledOn: '2026-12-01' };
    await mount({ ...IB_RUN_DAY_DETAIL, rows: [], headId: null, assumed: null, open: false, fills: [fill] });
    expect(entries()).toEqual([]);
    expect(q('ibRunDayHead')).toBeNull();
    expect(elementByTestId('ibRunDayFills').querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('marks a broker fill and a screenshot fill of the day with their badge, and a typed fill not at all', async () => {
    const fill = (id: number, source: IbFillDto['source']) => ({ ...IB_FILLS[0]!, id, source, cycleSeq: 2 });
    await mount({ ...IB_RUN_DAY_DETAIL, fills: [fill(31, 'broker'), fill(32, 'capture'), fill(33, 'manual')] });
    const badges = (id: number) => [...q(`ibRunDayFill-${id}`)!.querySelector('td')!.querySelectorAll('span')];
    expect(badges(31).map((b) => b.textContent)).toEqual(['Buy', 'broker']);
    expect(badges(32).map((b) => b.textContent)).toEqual(['Buy', 'screenshot']);
    expect(badges(33).map((b) => b.textContent)).toEqual(['Buy']);
    expect(badges(31)[1]!.className).toBe(badges(32)[1]!.className);
  });

  it('a failed read shows the error and Retry reads again', async () => {
    route.status = 500;
    await mount();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    route.status = 200;
    await h.click('Retry');
    expect(entries()).toEqual(['32']);
  });

  it('an opened IB day shows its cancelled lists, newest first', async () => {
    expect(container.textContent).not.toContain('Cancelled list of');
    const at = (iso: string) => Date.parse(iso) / 1000;
    const voided = [
      { n: 1, fixedAt: at('2026-12-01T09:31:00Z'), orders: [IB_ORDERS[0]!] },
      { n: 2, fixedAt: at('2026-12-01T16:00:00Z'), orders: [IB_ORDERS[5]!, IB_ORDERS[6]!] },
    ];
    await mount({ ...IB_RUN_DAY_DETAIL, voided } as IbRunDayDetailDto);
    const lists = [...container.querySelectorAll('[data-testid^="ibRunDayVoided-"]')];
    expect(lists.map((l) => l.querySelector('h4')!.textContent)).toEqual(['Cancelled list of 11:00 ET', 'Cancelled list of 04:31 ET']);
    expect(lists[0]!.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(lists[1]!.querySelectorAll('tbody tr')).toHaveLength(1);
  });
});
