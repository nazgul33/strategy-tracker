// IbOrdersPanel: the orders of the day, their warnings and explanation, and the sentences of a blocked plan. The notes about the sent orders are
// in IbOrdersPanelNotes.test.tsx, the two buttons in IbOrdersPanelActions.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { flush } from '../../testing/flush';
import type { IbOrderDto, IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { IB_DETAIL, IB_EXPLAIN, ibPlan } from '../../testing/ib';
import { withPlan } from '../../testing/ibOrdersPanel';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('IbOrdersPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (detail: IbRunDetailDto) => {
    await act(async () => root.render(d(IbOrdersPanel, { detail, onChanged: () => {} })));
    await flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const findButton = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  const rows = () =>
    [...container.querySelectorAll('[data-testid="ibOrderRow"]')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );

  beforeEach(() => {
    installFetchStub([]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists the orders of the day with their type, price, row kind and remarks', async () => {
    await render(IB_DETAIL);
    expect(container.querySelector('h2')!.textContent).toBe('Orders for 2026-12-08');
    expect([...container.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Side',
      'Order type',
      'Shares',
      'Price',
      'Row',
      'Remarks',
    ]);
    expect(rows()).toEqual([
      ['Buy', 'Limit on close (LOC)', '3', '$71.80', 'Main buy', ''],
      ['Buy', 'Limit on close (LOC)', '5', '$60.86', 'Average-price buy', ''],
      ['Buy', 'Limit on close (LOC)', '1', '$55.55', 'Ladder buy', ''],
      ['Buy', 'Limit on close (LOC)', '1', '$50.00', 'Ladder buy', ''],
      ['Buy', 'Limit on close (LOC)', '1', '$45.45', 'Ladder buy', ''],
      ['Sell', 'Limit on close (LOC)', '2', '$71.81', 'Quarter sell', ''],
      ['Sell', 'Limit order', '6', '$73.04', 'Take profit', ''],
    ]);
    expect(byId('ibProvisional')).toBeNull();
    expect(byId('ibWarnings')).toBeNull();
  });

  it('lists one line of explanation per step under "How these were computed", keeping the assumed-day steps of a blocked plan', async () => {
    const lines = () => container.querySelectorAll('[data-testid="ibExplain"] li');
    await render(IB_DETAIL);
    expect(byId('ibExplainTitle')!.textContent).toBe('How these were computed');
    expect(lines()).toHaveLength(12);
    const blocked: Partial<IbPlanDto> = { blocked: 'no-funds', kind: 'cycle-ended', orders: [], explain: [] };
    const steps = [{ code: 'assumed-day' as const, params: { date: '2026-12-07', close: '', high: '', filled: 0, notFilled: 0, uncertain: 0, notPlaced: 0, flag: 'no-close' } }];
    await render(withPlan(ibPlan({ ...blocked, explain: steps })));
    expect(lines()).toHaveLength(1);
    expect(byId('ibExplainTitle')!.textContent).toBe('How these were computed');
    await render(withPlan(ibPlan(blocked)));
    expect(byId('ibExplain')).toBeNull();
    await render(withPlan(ibPlan({ explain: IB_EXPLAIN })));
    expect(lines()).toHaveLength(12);
  });

  it('words the remarks and the warnings', async () => {
    const orders: IbOrderDto[] = [
      { side: 'buy', type: 'loc', kind: 'reverse-buy', price: '413000', shares: 17, remarks: ['big-number'] },
      { side: 'buy', type: 'loc', kind: 'ladder', price: '120000', shares: 1, remarks: ['below-range', 'forced-minimum'] },
      { side: 'sell', type: 'loc', kind: 'reverse-sell', price: '913000', shares: 9, remarks: ['above-range'] },
    ];
    await render(withPlan(ibPlan({ orders, warnings: ['forced-minimum', 'ref-fallback', 'missing-close', 'short-closes', 'gap-closes'] })));
    expect(rows().map((r) => r[5])).toEqual([
      'big number (rows above it merged)',
      'below order price acceptance range; forced minimum of one share',
      'above order price acceptance range',
    ]);
    expect(rows()[0]![4]).toBe('Reverse buy');
    expect([...byId('ibWarnings')!.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'The budget does not cover one share, so one share is ordered.',
      'No pre-market price was available, so the last close is the reference price.',
      'A stored close is missing; the numbers use the closes that exist.',
      'Fewer than five closes exist, so the five-day price uses the ones there are.',
      'The stored closes skip a trading day, so the five-day price includes an older close.',
    ]);

    await render(withPlan(ibPlan({ orders: [], warnings: ['no-cash'] })));
    expect(byId('ibWarnings')!.textContent).toBe('There is not enough cash for one share, so no buy orders are placed today.');
    expect(byId('ibNoOrders')!.textContent).toBe('No orders for this day.');
  });

  it('shows "market on close" in the price cell of a market-on-close order', async () => {
    const orders: IbOrderDto[] = [{ side: 'sell', type: 'moc', kind: 'reverse-sell', price: null, shares: 19, remarks: [] }];
    await render(withPlan(ibPlan({ kind: 'reverse', mode: 'reverse', reverseDay: 1, orders })));
    expect(rows()).toEqual([['Sell', 'Market on close (MOC)', '19', 'market on close', 'Reverse sell', '']]);
  });

  it('labels a provisional plan and offers Resend', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    expect(byId('ibProvisional')!.textContent).toBe('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent to Telegram by themselves; after that, the orders shown here change and "Resend to Telegram" sends them.');
    expect(findButton('Resend to Telegram')).toBeDefined();
  });

  const WAITING = 'The cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them to start the next cycle.';
  const NO_FUNDS = 'This cycle has ended and the cash left (with the surplus) is too little to start a new cycle, so no orders are placed. Close this run and start a new one.';
  const unsettled: Partial<IbPlanDto> = { blocked: 'unsettled', kind: 'cycle-ended' };

  it.each([
    ['paused', { blocked: 'paused' }, 'No orders for this day: the run is paused or closed.'],
    ['no-close', { blocked: 'no-close' }, 'No closing price is stored for the last trading day, so the orders cannot be computed yet.'],
    ['no-funds', { blocked: 'no-funds' }, NO_FUNDS],
    ['no-funds, with a close to wait for', { blocked: 'no-funds', waitingClose: '2026-12-07' }, NO_FUNDS],
    ['split-expected', { blocked: 'split-expected' }, 'No orders for this day: the split calendar lists a split that the price provider has not reported yet. The orders go out by themselves once it does.'],
    ['split-pending', { blocked: 'split-pending' }, 'No orders for this day: the price provider reported a split that is not recorded yet. The orders go out by themselves once it is recorded.'],
    ['split-merge', { blocked: 'split-merge' }, 'No orders for this day: a split you entered and the provider\'s split a few days apart may be the same split, and both count now. Decide above.'],
    ['split-books', { blocked: 'split-books' }, 'No orders for this day: the assumed split leaves the books below zero. Answer the split above.'],
    ['no-price', { blocked: 'no-price', provisional: false }, 'No orders for this day yet: there is no price of the day for this ticker.'],
    ['split-jump', { blocked: 'split-jump' }, "No orders for this day: today's price moved like a stock split."],
    ['unsettled', unsettled, WAITING],
    ['unsettled, with no close to wait for', { ...unsettled, waitingClose: null }, WAITING],
    [
      'unsettled, with a close to wait for',
      { ...unsettled, waitingClose: '2026-12-07' },
      'The cycle looks finished, but the close of 2026-12-07 is not stored yet. "Edit and book" can settle that day now, and "Confirm checked" on the Pending tab once its close is stored. The next cycle\'s orders go out once the day is settled or its close is stored.',
    ],
  ] as [string, Partial<IbPlanDto>, string][])('a plan blocked as %s shows its sentence instead of the table and no buttons', async (_name, over, sentence) => {
    await render(withPlan(ibPlan({ orders: [], explain: [], lastClose: null, ref: null, provisional: true, ...over })));
    expect(byId('ibBlocked')!.textContent).toBe(sentence);
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(0);
    expect(byId('ibExplain')).toBeNull();
  });
});
