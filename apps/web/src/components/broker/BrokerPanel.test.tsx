// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RunBrokerDto } from '../../api.runBroker.types';
import { alertTextOrNull, byId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { holdNext } from '../../testing/holdFetch';
import { goOffline } from '../../testing/offline';
import { brokerAsk, brokerOrder, brokerReservation, runBroker } from '../../testing/runBroker';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { BrokerPanel } = await import('./BrokerPanel');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('BrokerPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let answer: Route;
  let changed: number;

  beforeEach(() => {
    answer = { method: 'POST', url: '/api/runs/7/broker/asks/', json: { answered: 'now', route: 'run', runId: 7 } };
    calls = installFetchStub([answer]);
    changed = 0;
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  const render = async (broker: RunBrokerDto) => {
    await act(async () => root.render(d(LangProvider, null, d(BrokerPanel, { runId: 7, broker, onChanged: () => void (changed += 1) }))));
    await flush();
  };
  const click = async (id: string) => {
    await act(async () => byId(id)!.click());
    await flush();
  };
  const text = (id: string) => byId(id)?.textContent;
  const lines = (id: string) => [...byId(id)!.querySelectorAll('li')].map((li) => li.querySelector('[data-line]')!.textContent);
  const button = (id: string) => byId(id) as HTMLButtonElement;

  it('shows the account label, Manual and the live state', async () => {
    await render(runBroker());
    const panel = byId('brokerPanel')!;
    expect(panel.querySelector('h2')!.textContent).toBe('Broker');
    expect(panel.textContent).toContain('Main US · Meritz · ****7801');
    expect(text('brokerPanelAccount')).toBe('AccountMain US · Meritz · ****7801');
    expect(text('brokerPanelLevel')).toBe('LevelManual');
    expect(text('brokerPanelLive')).toBe('Live connectionoff');
  });

  it('words the other levels and live states', async () => {
    await render(runBroker({ level: 'semi', live: 'up' }));
    expect(text('brokerPanelLevel')).toBe('LevelSemi-automatic');
    expect(text('brokerPanelLive')).toBe('Live connectionup');
    await render(runBroker({ level: 'full', live: 'down' }));
    expect(text('brokerPanelLevel')).toBe('LevelFull automatic');
    expect(text('brokerPanelLive')).toBe('Live connectiondown');
  });

  it("lists today's orders with status and who placed them", async () => {
    await render(runBroker({
      orders: [
        brokerOrder(),
        brokerOrder({ id: 43, brokerOrderNo: '1741316', side: 'sell', type: 'market', price: null, shares: 5, filledShares: 0, status: 'cancelled', placedAt: null }),
      ],
    }));
    expect(byId('brokerOrders')!.querySelector('h3')!.textContent).toBe("Today's orders");
    expect(lines('brokerOrders')).toEqual(['Buy 3 sh LOC $20.00 · filled 3 · filled · by you', 'Sell 5 sh Market · filled 0 · cancelled · by you']);
    expect(byId('brokerPanel')!.textContent).not.toContain('No broker orders today.');
    // The time the order was placed, in the display zone (UTC here); an order with no time has none.
    expect(byId('brokerOrder-41')!.querySelector('time')!.textContent).toBe('14:40');
    expect(byId('brokerOrder-41')!.querySelector('time')!.getAttribute('title')).toBe('2026-12-18 14:40');
    expect(byId('brokerOrder-43')!.querySelector('time')).toBeNull();
    // An order that ended with nothing filled is dimmed.
    expect(byId('brokerOrder-41')!.hasAttribute('data-over')).toBe(false);
    expect(byId('brokerOrder-43')!.hasAttribute('data-over')).toBe(true);
  });

  it('marks an order and a reservation that no run owns yet', async () => {
    await render(runBroker({ orders: [brokerOrder({ unrouted: true })], reservations: [brokerReservation({ unrouted: true })] }));
    expect(lines('brokerOrders')).toEqual(['Buy 3 sh LOC $20.00 · filled 3 · filled · by you · not assigned to a run yet']);
    expect(lines('brokerReservations')).toEqual(['Buy 5 sh LOC $19.50 · 2026-12-14 to 2026-12-24 · filled 2 · not assigned to a run yet']);
  });

  it('marks an unrouted order and reservation in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render(runBroker({ orders: [brokerOrder({ unrouted: true })], reservations: [brokerReservation({ unrouted: true })] }));
    expect(lines('brokerOrders')[0]).toEndWith(' · 아직 런에 배정되지 않음');
    expect(lines('brokerReservations')[0]).toEndWith(' · 아직 런에 배정되지 않음');
  });

  it('says so when there is no order today', async () => {
    await render(runBroker());
    expect(byId('brokerOrders')!.textContent).toBe("Today's ordersNo broker orders today.");
    expect(byId('brokerOrders')!.querySelector('li')).toBeNull();
  });

  it('lists reservations when there are some, and says none otherwise', async () => {
    await render(runBroker({ reservations: [brokerReservation(), brokerReservation({ id: 52, side: 'sell', type: 'limit', price: '250000', filledShares: 0, startsOn: '2026-12-21', endsOn: '2026-12-31' })] }));
    expect(byId('brokerReservations')!.querySelector('h3')!.textContent).toBe('Reservations');
    expect(lines('brokerReservations')).toEqual(['Buy 5 sh LOC $19.50 · 2026-12-14 to 2026-12-24 · filled 2', 'Sell 5 sh Limit $25.00 · 2026-12-21 to 2026-12-31 · filled 0']);
    expect(byId('brokerPanel')!.textContent).not.toContain('No reservations.');

    await render(runBroker());
    expect(byId('brokerReservations')!.textContent).toBe('ReservationsNo reservations.');
  });

  it('shows no question when no order waits for an answer', async () => {
    await render(runBroker({ orders: [brokerOrder()] }));
    expect(byId('brokerAsks')).toBeNull();
    expect(byId('brokerPanel')!.textContent).not.toContain('Which run?');
  });

  it('an ask has This run and Personal; pressing This run posts and reloads', async () => {
    await render(runBroker({ asks: [brokerAsk()] }));
    expect(byId('brokerAsks')!.querySelector('h3')!.textContent).toBe('Which run?');
    expect(lines('brokerAsks')).toEqual(['Order 1741400: Sell 10 sh TQQQ @ $60.02']);
    expect([...byId('brokerAsk-42')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['This run', 'Personal']);

    await click('brokerAskRun-42');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/runs/7/broker/asks/42', body: { to: 'run' } }]);
    expect(changed).toBe(1);
    expect(alertTextOrNull()).toBeNull();
    // The answered ask is gone at once, before the page's next read drops it.
    expect(byId('brokerAsk-42')).toBeNull();
    expect(byId('brokerAsks')).toBeNull();
  });

  it('pressing Personal posts { to: personal } and reloads', async () => {
    answer.json = { answered: 'now', route: 'personal', runId: null };
    await render(runBroker({ asks: [brokerAsk(), brokerAsk({ orderId: 44, brokerOrderNo: '1741401' })] }));
    await click('brokerAskPersonal-44');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/runs/7/broker/asks/44', body: { to: 'personal' } }]);
    expect(changed).toBe(1);
    expect(byId('brokerAsk-44')).toBeNull();
    expect(byId('brokerAsk-42')).not.toBeNull();
  });

  it('every ask button is off while an answer is on its way', async () => {
    await render(runBroker({ asks: [brokerAsk(), brokerAsk({ orderId: 44, brokerOrderNo: '1741401' })] }));
    const held = holdNext('POST', '/broker/asks/42');
    await click('brokerAskRun-42');
    for (const id of ['brokerAskRun-42', 'brokerAskPersonal-42', 'brokerAskRun-44', 'brokerAskPersonal-44']) expect(button(id).disabled).toBe(true);
    expect(byId('brokerAsks')!.getAttribute('aria-busy')).toBe('true');
    await click('brokerAskPersonal-44');

    await act(async () => held.release());
    await flush();
    // The press on the other ask sent nothing.
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/runs/7/broker/asks/42', body: { to: 'run' } }]);
    expect(changed).toBe(1);
    expect(byId('brokerAsk-42')).toBeNull();
    for (const id of ['brokerAskRun-44', 'brokerAskPersonal-44']) expect(button(id).disabled).toBe(false);
  });

  it('a 409 route-stale is worded', async () => {
    answer.status = 409;
    answer.json = { error: 'route-stale' };
    await render(runBroker({ asks: [brokerAsk()] }));
    await click('brokerAskRun-42');
    expect(alertTextOrNull()).toBe('This order can no longer go to this run.');
    // The panel is read again: the server no longer offers what it refused.
    expect(changed).toBe(1);
    // The words stay when that read drops the ask.
    await render(runBroker());
    expect(alertTextOrNull()).toBe('This order can no longer go to this run.');
    expect(byId('brokerAsks')!.querySelector('li')).toBeNull();
  });

  it('an answer given before is said, and the panel is read again', async () => {
    answer.json = { answered: 'before', route: 'personal', runId: null };
    await render(runBroker({ asks: [brokerAsk()] }));
    await click('brokerAskRun-42');
    expect(text('brokerAskNote')).toBe('Already answered.');
    expect(byId('brokerAskNote')!.getAttribute('role')).toBe('status');
    expect(alertTextOrNull()).toBeNull();
    expect(changed).toBe(1);
    expect(byId('brokerAsk-42')).toBeNull();
  });

  it('a failed request is worded, keeps the ask and reads nothing again', async () => {
    await render(runBroker({ asks: [brokerAsk()] }));
    goOffline('POST', '/broker/asks/');
    await click('brokerAskRun-42');
    expect(alertTextOrNull()).toBe('Could not reach the server. Check the connection and try again.');
    expect(changed).toBe(0);
    expect(button('brokerAskRun-42').disabled).toBe(false);
    expect(button('brokerAskPersonal-42').disabled).toBe(false);
  });

  it('the next press clears the words of the last one', async () => {
    answer.status = 409;
    answer.json = { error: 'route-stale' };
    await render(runBroker({ asks: [brokerAsk(), brokerAsk({ orderId: 44, brokerOrderNo: '1741401' })] }));
    await click('brokerAskRun-42');
    expect(alertTextOrNull()).toBe('This order can no longer go to this run.');
    answer.status = 200;
    answer.json = { answered: 'now', route: 'personal', runId: null };
    await click('brokerAskPersonal-44');
    expect(alertTextOrNull()).toBeNull();
  });

  it('no level dropdown, no dry run, no cancel button', async () => {
    await render(runBroker({ orders: [brokerOrder({ status: 'open', filledShares: 0 })], reservations: [brokerReservation()], asks: [brokerAsk()] }));
    const panel = byId('brokerPanel')!;
    expect(panel.querySelector('select')).toBeNull();
    expect(panel.querySelector('input')).toBeNull();
    expect([...panel.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual(['brokerAskRun-42', 'brokerAskPersonal-42']);

    await render(runBroker({ orders: [brokerOrder({ status: 'open', filledShares: 0 })], reservations: [brokerReservation()] }));
    expect(byId('brokerPanel')!.querySelector('button')).toBeNull();
  });

  it('is worded in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render(runBroker({ live: 'up', orders: [brokerOrder()], asks: [brokerAsk()] }));
    expect(byId('brokerPanel')!.querySelector('h2')!.textContent).toBe('증권사');
    expect(text('brokerPanelAccount')).toBe('계좌Main US · 메리츠증권 · ****7801');
    expect(text('brokerPanelLevel')).toBe('자동화 단계수동');
    expect(text('brokerPanelLive')).toBe('실시간 연결연결됨');
    expect(lines('brokerOrders')).toEqual(['매수 3주 LOC $20.00 · 체결 3주 · 체결 · 직접']);
    expect(byId('brokerReservations')!.textContent).toBe('예약 주문예약 주문이 없습니다.');
    expect(byId('brokerAsks')!.querySelector('h3')!.textContent).toBe('어느 런의 주문인가요?');
    expect([...byId('brokerAsk-42')!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['이 런', '개인']);
  });
});
