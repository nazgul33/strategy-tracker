// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbOrderDto, IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { IB_DETAIL, IB_RUN, ibPlan } from '../../testing/ib';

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

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const withPlan = (plan: IbPlanDto): IbRunDetailDto => ({ ...IB_DETAIL, plan });
const resend = { method: 'POST' as const, url: '/api/ib/runs/5/resend', status: 200, json: { logId: 31, sent: true, delivered: true } as unknown };

const reference = { method: 'POST' as const, url: '/api/ib/runs/5/reference', status: 200, json: { outcome: 'stored', resent: false } as unknown };

describe('IbOrdersPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const render = async (detail: IbRunDetailDto) => {
    await act(async () => root.render(d(IbOrdersPanel, { detail, onChanged: () => {} })));
    await flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const findButton = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  const click = async (text: string) => {
    await act(async () => findButton(text)!.click());
    await flush();
  };
  const rows = () =>
    [...container.querySelectorAll('[data-testid="ibOrderRow"]')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );

  beforeEach(() => {
    resend.status = 200;
    resend.json = { logId: 31, sent: true, delivered: true };
    reference.status = 200;
    reference.json = { outcome: 'stored', resent: false };
    calls = installFetchStub([resend, reference]);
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

  it('lists one line of explanation per step under "How these were computed"', async () => {
    await render(IB_DETAIL);
    expect(byId('ibExplainTitle')!.textContent).toBe('How these were computed');
    expect(container.querySelectorAll('[data-testid="ibExplain"] li')).toHaveLength(12);
  });

  it('words the remarks and the warnings', async () => {
    const orders: IbOrderDto[] = [
      { side: 'buy', type: 'loc', kind: 'reverse-buy', price: '413000', shares: 17, remarks: ['big-number'] },
      { side: 'buy', type: 'loc', kind: 'ladder', price: '120000', shares: 1, remarks: ['below-range', 'forced-minimum'] },
      { side: 'sell', type: 'loc', kind: 'reverse-sell', price: '913000', shares: 9, remarks: ['above-range'] },
    ];
    await render(withPlan(ibPlan({ orders, warnings: ['forced-minimum', 'ref-fallback', 'missing-close', 'short-closes'] })));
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
    ]);
  });

  it('words the no-cash warning', async () => {
    await render(withPlan(ibPlan({ orders: [], warnings: ['no-cash'] })));
    expect(byId('ibWarnings')!.textContent).toBe('There is not enough cash for one share, so no buy orders are placed today.');
    expect(byId('ibNoOrders')!.textContent).toBe('No orders for this day.');
  });

  it('shows "market on close" in the price cell of a market-on-close order', async () => {
    const orders: IbOrderDto[] = [{ side: 'sell', type: 'moc', kind: 'reverse-sell', price: null, shares: 19, remarks: [] }];
    await render(withPlan(ibPlan({ kind: 'reverse', mode: 'reverse', reverseDay: 1, orders })));
    expect(rows()).toEqual([['Sell', 'Market on close (MOC)', '19', 'market on close', 'Reverse sell', '']]);
  });

  it('labels a provisional plan and offers Resend and the fetch', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    expect(byId('ibProvisional')!.textContent).toBe('Provisional: no pre-market price is stored for this day yet, so the last close stands in. If one is stored before 09:30 New York, the orders that replace these are sent to Telegram by themselves; after that, the orders shown here change and "Resend to Telegram" sends them.');
    expect(findButton('Resend to Telegram')).toBeDefined();
    expect(findButton('Try fetching the current price')).toBeDefined();
  });

  it('offers only Resend on a final plan', async () => {
    await render(IB_DETAIL);
    expect(findButton('Resend to Telegram')).toBeDefined();
    expect(findButton('Try fetching the current price')).toBeUndefined();
  });

  it.each([
    ['paused', 'No orders for this day: the run is paused or closed.'],
    ['no-close', 'No closing price is stored for the last trading day, so the orders cannot be computed yet.'],
    ['no-funds', 'This cycle has ended and the cash left (with the surplus) is too little to start a new cycle, so no orders are placed. Close this run and start a new one.'],
    ['split-expected', 'No orders for this day: the split calendar lists a split that the price provider has not reported yet. The orders go out by themselves once it does.'],
    ['split-pending', 'No orders for this day: the price provider reported a split that is not recorded yet. The orders go out by themselves once it is recorded.'],
  ] as const)('a plan blocked as %s shows its sentence instead of the table and no buttons', async (blocked, sentence) => {
    await render(withPlan(ibPlan({ blocked, orders: [], explain: [], lastClose: null, ref: null, provisional: true })));
    expect(byId('ibBlocked')!.textContent).toBe(sentence);
    expect(container.querySelector('table')).toBeNull();
    expect(findButton('Resend to Telegram')).toBeUndefined();
    expect(findButton('Try fetching the current price')).toBeUndefined();
    expect(byId('ibExplain')).toBeNull();
  });

  it('says for no-funds that no new cycle can be started, not that one is coming', async () => {
    await render(withPlan(ibPlan({ blocked: 'no-funds', orders: [], explain: [], lastClose: null, ref: null })));
    const shown = byId('ibBlocked')!.textContent!;
    expect(shown).toBe(lookup('en', 'ib.blocked.noFunds'));
    expect(shown).toContain('too little to start a new cycle');
    expect(shown).not.toContain('until the next cycle starts');
    expect(lookup('ko', 'ib.blocked.noFunds')).toContain('새 사이클을 시작하기에 부족');
  });

  it('the no-funds note tells the owner to close the run', async () => {
    await render(withPlan(ibPlan({ blocked: 'no-funds', orders: [], explain: [], lastClose: null, ref: null })));
    expect(byId('ibBlocked')!.textContent).toContain('Close this run and start a new one.');
    expect(lookup('ko', 'ib.blocked.noFunds')).toContain('이 런을 종료하고 새 런을 시작하세요.');
  });

  it('words the waiting state', async () => {
    await render(withPlan(ibPlan({ blocked: 'unsettled', kind: 'cycle-ended', orders: [], explain: [] })));
    expect(byId('ibBlocked')!.textContent).toBe('The cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them to start the next cycle.');
    expect(container.querySelector('table')).toBeNull();
    expect(findButton('Resend to Telegram')).toBeUndefined();
  });

  it('words the quantity column of a table apart from the shares held', async () => {
    expect(lookup('en', 'ib.colQty')).toBe('Shares');
    expect(lookup('ko', 'ib.colQty')).toBe('수량');
    expect(lookup('ko', 'ib.colShares')).toBe('보유 수량');
    await render(IB_DETAIL);
    const heads = [...container.querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toContain(lookup('en', 'ib.colQty'));
  });

  it('Resend posts an empty body and shows the note', async () => {
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect([...calls]).toEqual([{ method: 'POST', url: `/api/ib/runs/${IB_RUN.id}/resend`, body: {} }]);
    expect(byId('ibResendNote')!.textContent).toBe('Sent to Telegram (entry #31).');
  });

  it('says so when nothing went to Telegram', async () => {
    resend.json = { logId: 32, sent: false };
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect(byId('ibResendNote')!.textContent).toBe('Nothing was sent to Telegram (entry #32).');
  });

  it('there is no "Save to log" button', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    expect(findButton('Save to log')).toBeUndefined();
  });

  it('shows "Try fetching the current price" only for a provisional, unblocked plan dated today', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    expect(byId('ibFetchRef')!.textContent).toBe('Try fetching the current price');
    await render(IB_DETAIL);
    expect(byId('ibFetchRef')).toBeNull();
    await render(withPlan(ibPlan({ provisional: true, blocked: 'unsettled', orders: [], explain: [] })));
    expect(byId('ibFetchRef')).toBeNull();
    await render({ ...withPlan(ibPlan({ provisional: true })), today: '2026-12-07' });
    expect(byId('ibFetchRef')).toBeNull();
  });

  it('hides the button before 04:30 New York, the time of the method\'s reference price, and shows it from 04:30', async () => {
    await render({ ...withPlan(ibPlan({ provisional: true })), nowTime: '04:29' });
    expect(byId('ibFetchRef')).toBeNull();
    expect(byId('ibProvisional')).not.toBeNull();
    await render({ ...withPlan(ibPlan({ provisional: true })), nowTime: '04:30' });
    expect(byId('ibFetchRef')).not.toBeNull();
  });

  it.each([
    ['stored', false, 'A pre-market price was stored: the orders are final.'],
    ['stored', true, 'A pre-market price was stored: the orders are final and were sent to Telegram, replacing the earlier ones.'],
    ['final', false, 'The orders are final already: a reference price was stored meanwhile.'],
    ['blocked', false, 'No orders can be sent now, so nothing was fetched.'],
    ['not-today', false, 'These orders are for a later day; no pre-market price exists for it yet.'],
    ['too-early', false, 'The pre-market price is taken at 04:30 New York; try again after 04:30.'],
    ['no-price', false, 'No pre-market price could be fetched. The orders shown are provisional: they are worked out from the last close.'],
  ] as const)('a press: busy while it runs, then the note of the outcome %s (resent %s) and onChanged', async (outcome, resent, text) => {
    reference.json = { outcome, resent, delivered: resent };
    let changed = 0;
    await act(async () => root.render(d(IbOrdersPanel, { detail: withPlan(ibPlan({ provisional: true })), onChanged: () => (changed += 1) })));
    await flush();
    const held = holdNext('POST', '/reference');
    await act(async () => (byId('ibFetchRef') as HTMLButtonElement).click());
    expect([...container.querySelectorAll('button')].every((b) => b.disabled)).toBe(true);
    held.release();
    await flush();
    expect([...calls]).toEqual([{ method: 'POST', url: `/api/ib/runs/${IB_RUN.id}/reference`, body: {} }]);
    expect(byId('ibFetchRefNote')!.textContent).toBe(text);
    expect(changed).toBe(1);
    expect([...container.querySelectorAll('button')].every((b) => !b.disabled)).toBe(true);
  });

  it.each([
    ['stored', 'text-positive'],
    ['storedSent', 'text-positive'],
    ['storedLogged', 'text-warning'],
    ['final', 'text-positive'],
    ['blocked', 'text-warning'],
    ['not-today', 'text-warning'],
    ['too-early', 'text-warning'],
    ['no-price', 'text-warning'],
  ] as const)('the note of the outcome %s has the tone %s', async (outcome, tone) => {
    reference.json = {
      outcome: outcome === 'storedSent' || outcome === 'storedLogged' ? 'stored' : outcome,
      resent: outcome === 'storedSent' || outcome === 'storedLogged',
      delivered: outcome === 'storedSent',
    };
    await render(withPlan(ibPlan({ provisional: true })));
    await act(async () => (byId('ibFetchRef') as HTMLButtonElement).click());
    await flush();
    expect(byId('ibFetchRefNote')!.className).toContain(tone);
  });

  it('a blocked note stays visible when the page re-reads and the plan turns blocked', async () => {
    reference.json = { outcome: 'blocked', resent: false };
    await render(withPlan(ibPlan({ provisional: true })));
    await act(async () => (byId('ibFetchRef') as HTMLButtonElement).click());
    await flush();
    await render(withPlan(ibPlan({ provisional: true, blocked: 'unsettled', orders: [], explain: [] })));
    expect(byId('ibBlocked')).not.toBeNull();
    expect(byId('ibFetchRefNote')!.textContent).toBe('No orders can be sent now, so nothing was fetched.');
  });

  it('a 409 ib-split-pending shows its error text', async () => {
    reference.status = 409;
    reference.json = { error: 'ib-split-pending' };
    await render(withPlan(ibPlan({ provisional: true })));
    await act(async () => (byId('ibFetchRef') as HTMLButtonElement).click());
    await flush();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(
      'A split the price provider reported is not recorded yet; the orders stay provisional. Try again later.',
    );
    expect(byId('ibFetchRefNote')).toBeNull();
  });

  it('words a refusal and an unreachable server, and clears the old note on the next try', async () => {
    resend.status = 409;
    resend.json = { error: 'ib-nothing-to-send' };
    await render(IB_DETAIL);
    await click('Resend to Telegram');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(
      'There are no orders to send: the run is paused, has no closing price, or has no cash left.',
    );
    resend.status = 200;
    resend.json = { logId: 34, sent: true, delivered: true };
    await click('Resend to Telegram');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(byId('ibResendNote')!.textContent).toContain('#34');
    goOffline('POST', '/api/ib/runs/5/resend');
    await click('Resend to Telegram');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(
      'Could not reach the server. Check the connection and try again.',
    );
    expect(byId('ibResendNote')).toBeNull();
  });

  it('disables both buttons while a request is in flight', async () => {
    await render(withPlan(ibPlan({ provisional: true })));
    const held = holdNext('POST', '/resend');
    await act(async () => findButton('Resend to Telegram')!.click());
    const buttons = [...container.querySelectorAll('button')];
    expect(buttons).toHaveLength(2);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    held.release();
    await flush();
    expect(calls).toHaveLength(1);
    expect([...container.querySelectorAll('button')].every((b) => !b.disabled)).toBe(true);
  });
});
