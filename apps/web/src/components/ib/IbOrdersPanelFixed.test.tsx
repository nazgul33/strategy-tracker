// IbOrdersPanel once the day's orders are stored (`fixed`), and when the outside calendar says the market is closed: which orders it lists,
// which lines it says and which buttons it has.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbOrderDto, IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { IB_DETAIL, IB_RUN, ibPlan } from '../../testing/ib';
import { ibEarly } from '../../testing/ibEarly';
import { ibFixed, ibPart } from '../../testing/ibOrdersPanel';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');
const { IbSummary } = await import('./IbSummary');
const { IbRunPage } = await import('../../pages/IbRun');
const { LangProvider } = await import('../../i18n');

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

const DIFFER = 'The books changed after these orders were sent. They stay as sent; changes apply from the next trading morning.';
const SENT: IbOrderDto[] = [
  { side: 'buy', type: 'loc', kind: 'main', price: '700000', shares: 2, remarks: [] },
  { side: 'sell', type: 'limit', kind: 'take-profit', price: '800000', shares: 4, remarks: [] },
];
const SENT_ROWS = [
  ['Buy', 'Limit on close (LOC)', '2', '$70.00', 'Main buy', ''],
  ['Sell', 'Limit order', '4', '$80.00', 'Take profit', ''],
];
/** Fixed orders that the plan of `IB_DETAIL` does not have, the limit part first as the wire has it. */
const OTHERS = ibFixed({ parts: [ibPart('limit', [SENT[1]!]), ibPart('close', [SENT[0]!])] });
const blockedPlan = (blocked: IbPlanDto['blocked']): IbPlanDto => ibPlan({ blocked, orders: [], explain: [] });

describe('IbOrdersPanel with the day fixed', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  const answer: Route = { method: 'POST', url: '/api/ib/runs/5/market-open', json: {} };
  const detail: Route = { url: '/api/ib/runs/5', json: IB_DETAIL };

  const render = async (over: Partial<IbRunDetailDto>) => {
    await act(async () => root.render(null));
    const value = { ...IB_DETAIL, ...over };
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail: value, onChanged: () => {} }))));
    await h.flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const text = (id: string) => byId(id)?.textContent ?? null;
  const rows = () => [...container.querySelectorAll('[data-testid="ibOrderRow"]')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
  const buttons = () => [...container.querySelectorAll('[data-testid="ibOrdersPanel"] button')].map((b) => b.textContent);

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    detail.json = IB_DETAIL;
    calls = installFetchStub([answer, { url: '/notifications', json: [] }, { url: '/fills', json: [] }, { url: '/corrections', json: [] }, detail]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a fixed day shows the sent orders although the plan has others', async () => {
    await render({ fixed: OTHERS, sent: 'differs' });
    expect(rows()).toEqual(SENT_ROWS);
    expect(text('ibOrdersDiffer')).toBe(DIFFER);
    expect(byId('ibOrdersNotSent')).toBeNull();
    expect(buttons()).toEqual(['Resend to Telegram']);
  });

  it('a day whose cycle looks finished still shows the sent orders', async () => {
    // The split blocks answer `differs` only for a plan of another cycle.
    for (const blocked of ['unsettled', 'no-funds', 'split-books'] as const) {
      await render({ fixed: OTHERS, sent: 'differs', plan: blockedPlan(blocked) });
      expect(rows(), blocked).toEqual(SENT_ROWS);
      expect(byId('ibBlocked'), blocked).toBeNull();
      expect(byId('ibNoOrders'), blocked).toBeNull();
      expect(text('ibOrdersDiffer'), blocked).toBe(DIFFER);
      expect(buttons(), blocked).toEqual(['Resend to Telegram']);
    }
  });

  it('a cancelled day shows its cause, no table and no Resend', async () => {
    const SPLIT = 'A stock split, or a price move like one, came after the orders went out: cancel them at your broker. Nothing more is sent for this day.';
    const PAUSE = 'You paused the run after the orders went out: cancel them at your broker. Nothing more is sent for this day, even if you resume the run today.';
    const split = { cause: 'split', splitOn: '2026-12-08' } as const;
    const cases = [
      { name: 'split', cancelled: split, status: 'paused', blocked: 'paused', line: SPLIT },
      { name: 'pause', cancelled: { cause: 'pause' }, status: 'paused', blocked: 'paused', line: PAUSE },
      { name: 'pause, resumed the same day', cancelled: { cause: 'pause' }, status: 'active', blocked: 'cancelled', line: PAUSE },
    ] as const;
    for (const c of cases) {
      await render({ run: { ...IB_RUN, status: c.status }, fixed: ibFixed({ cancelled: c.cancelled }), sent: 'none', plan: blockedPlan(c.blocked) });
      expect(text('ibCancelled'), c.name).toBe(c.line);
      expect(byId('ibBlocked'), c.name).toBeNull();
      expect(byId('ibOrdersNotSent'), c.name).toBeNull();
      expect(container.querySelector('table'), c.name).toBeNull();
      expect(buttons(), c.name).toEqual([]);
    }
  });

  it('blocked no-price shows the star price and no Resend', async () => {
    const value = { ...IB_DETAIL, sent: 'none' as const, plan: ibPlan({ blocked: 'no-price', orders: [], explain: [], ref: null }) };
    await act(async () => root.render(d(LangProvider, null, d(IbSummary, { detail: value }), d(IbOrdersPanel, { detail: value, onChanged: () => {} }))));
    await h.flush();
    expect(text('ibSummary')).toContain('$71.81');
    expect(text('ibBlocked')).toBe('No orders for this day yet: there is no price of the day for this ticker.');
    expect(buttons()).toEqual([]);
  });

  it('"The market is open" posts and re-reads the run', async () => {
    detail.json = { ...IB_DETAIL, sent: 'none', marketClosed: true };
    answer.json = { outcome: 'sent' };
    await act(async () => root.render(d(LangProvider, null, d(IbRunPage, { id: 5 }))));
    await h.flush();
    expect(text('ibMarketClosed')).toContain('The outside calendar says the market is closed today, so no orders were sent.');
    expect(text('ibOrdersNotSent')).toBe('These orders were not sent.');
    expect(buttons()).toEqual(['The market is open']);
    detail.json = { ...IB_DETAIL, fixed: ibFixed(), sent: 'same' };
    await h.click('The market is open');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/market-open', body: {} }]);
    expect(byId('ibMarketClosed')).toBeNull();
    expect(text('ibMarketOpenNote')).toBe('The orders were sent.');
    expect(buttons()).toEqual(['Resend to Telegram']);
  });

  it.each([
    ['no-orders', 'No orders could be sent; the message on Telegram says why.'],
    ['not-needed', 'Nothing was sent. This no longer applies: the market has closed, or the run is paused or closed, or its orders of today were cancelled.'],
  ])('a press answered %s says so', async (outcome, sentence) => {
    answer.json = { outcome };
    await render({ sent: 'none', marketClosed: true });
    await h.click('The market is open');
    expect(text('ibMarketOpenNote')).toBe(sentence);
  });

  it('a day with one unreadable part says so', async () => {
    const fixed = ibFixed({ parts: [ibPart('limit', [SENT[1]!]), ibPart('close', null)], differs: ['close'] });
    await render({ fixed, sent: 'differs' });
    expect(text('ibOrdersUnreadable')).toBe('The stored orders of this day cannot be read.');
    // The server counts such a part as differing; the books need not have changed.
    expect(byId('ibOrdersDiffer')).toBeNull();
    expect(container.querySelector('table')).toBeNull();
    expect(byId('ibNoOrders')).toBeNull();
    expect(byId('ibBlocked')).toBeNull();
    expect(buttons()).toEqual(['Resend to Telegram']);
  });

  it('with nothing fixed the orders are the plan\'s, said not sent, with no button', async () => {
    await render({ sent: 'none' });
    expect(rows()).toHaveLength(7);
    expect(text('ibOrdersNotSent')).toBe('These orders were not sent.');
    expect(byId('ibOrdersDiffer')).toBeNull();
    expect(buttons()).toEqual([]);
  });

  it('sent orders that still match have no line about them', async () => {
    await render({ fixed: ibFixed(), sent: 'same' });
    expect(rows().map((r) => r[3])).toEqual(['$71.80', '$60.86', '$55.55', '$50.00', '$45.45', '$71.81', '$73.04']);
    expect([byId('ibOrdersDiffer'), byId('ibOrdersNotSent'), byId('ibOrdersUndelivered'), byId('ibClosedOrdersOut')]).toEqual([null, null, null, null]);
    expect(buttons()).toEqual(['Resend to Telegram']);
  });

  it('a day fixed with no orders says there are none', async () => {
    await render({ fixed: ibFixed({ parts: [ibPart('limit', []), ibPart('close', [])] }) });
    expect(text('ibNoOrders')).toBe('No orders for this day.');
  });

  it('says that the orders message did not reach Telegram, beside a blocked plan too', async () => {
    const line = 'The orders message for this day did not reach Telegram; press "Resend to Telegram".';
    for (const plan of [IB_DETAIL.plan, blockedPlan('unsettled')]) {
      await render({ fixed: ibFixed(), undelivered: true, plan });
      expect(text('ibOrdersUndelivered')).toBe(line);
    }
  });

  it('a paused run with its orders out and no cancel mark lists them', async () => {
    await render({ run: { ...IB_RUN, status: 'paused' }, fixed: ibFixed({ parts: OTHERS.parts }), plan: blockedPlan('paused') });
    expect(rows()).toEqual(SENT_ROWS);
    expect(byId('ibBlocked')).toBeNull();
    expect(byId('ibClosedOrdersOut')).toBeNull();
    expect(buttons()).toEqual(['Resend to Telegram']);
  });

  it('a run closed with its orders out says to cancel them', async () => {
    await render({ run: { ...IB_RUN, status: 'closed' }, fixed: ibFixed(), plan: blockedPlan('paused') });
    expect(text('ibClosedOrdersOut')).toBe('This run was closed after the orders of 2026-12-08 went out: cancel them at your broker if they still stand.');
    expect(rows()).toHaveLength(7);
    expect(byId('ibBlocked')).toBeNull();
    await render({ run: { ...IB_RUN, status: 'closed' }, fixed: ibFixed({ cancelled: { cause: 'pause' } }), sent: 'none', plan: blockedPlan('paused') });
    expect(byId('ibClosedOrdersOut')).toBeNull();
  });

  it('marks the take-profit reached today on the sent row, not the plan\'s', async () => {
    const early = ibEarly({ order: SENT[1]! });
    await render({ fixed: OTHERS, sent: 'differs', plan: ibPlan({ early: [early] }) });
    expect(byId('ibEarlyNote')!.tagName).not.toBe('P');
    expect(byId('ibEarlyNote')!.closest('tbody')!.textContent).toContain('$80.00');
  });
});
