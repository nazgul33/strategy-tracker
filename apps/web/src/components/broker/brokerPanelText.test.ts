import { describe, expect, test } from 'bun:test';

import { lookup } from '../../i18n/catalog';
import { brokerAsk, brokerOrder, brokerReservation, runBroker } from '../../testing/runBroker';
import { askLine, brokerAccountText, brokerPriceText, liveTone, orderIsOver, orderLine, reservationLine } from './brokerPanelText';

const en = (k: string, p?: Record<string, string | number>) => lookup('en', k, p);
const ko = (k: string, p?: Record<string, string | number>) => lookup('ko', k, p);

describe('brokerPriceText', () => {
  test('shows two decimals, and more only when the price has them', () => {
    expect(brokerPriceText('200000')).toBe('$20.00');
    expect(brokerPriceText('199800')).toBe('$19.98');
    expect(brokerPriceText('6880')).toBe('$0.688');
    expect(brokerPriceText('6883')).toBe('$0.6883');
    expect(brokerPriceText('12345000')).toBe('$1,234.50');
  });

  test('is a dash for a price that cannot be read', () => {
    expect(brokerPriceText('')).toBe('—');
    expect(brokerPriceText('20.00')).toBe('—');
  });
});

describe('the Broker panel lines', () => {
  test('the account is the label Settings shows', () => {
    expect(brokerAccountText(runBroker().account, en)).toBe('Main US · Meritz · ****7801');
  });

  test('an order line has the side, shares, type, price, filled shares, status and who placed it', () => {
    expect(orderLine(brokerOrder(), en)).toBe('Buy 3 sh LOC $20.00 · filled 3 · filled · by you');
    expect(orderLine(brokerOrder({ side: 'sell', type: 'limit', price: '600000', shares: 10, filledShares: 6, status: 'partly', origin: 'app' }), en)).toBe(
      'Sell 10 sh Limit $60.00 · filled 6 · partly filled · by the app',
    );
    expect(orderLine(brokerOrder({ status: 'cancelled', filledShares: 0, origin: 'adopted' }), en)).toBe('Buy 3 sh LOC $20.00 · filled 0 · cancelled · by adopted');
  });

  test('an order without a price shows its type and no price', () => {
    expect(orderLine(brokerOrder({ type: 'market', price: null, status: 'open', filledShares: 0 }), en)).toBe('Buy 3 sh Market · filled 0 · open · by you');
    expect(orderLine(brokerOrder({ type: 'moc', price: null }), en)).toBe('Buy 3 sh MOC · filled 3 · filled · by you');
    // A market order is shown without a price even when the broker sends one.
    expect(orderLine(brokerOrder({ type: 'market', price: '0' }), en)).toBe('Buy 3 sh Market · filled 3 · filled · by you');
  });

  test('every status, origin and type has its words in both languages', () => {
    const statuses = ['asked', 'sending', 'open', 'partly', 'filled', 'cancelling', 'cancelled', 'refused', 'expired', 'unknown'] as const;
    expect(statuses.map((s) => en(`broker.status.${s}`))).toEqual(['asked', 'sending', 'open', 'partly filled', 'filled', 'cancelling', 'cancelled', 'refused', 'expired', 'unknown']);
    expect(statuses.map((s) => ko(`broker.status.${s}`))).toEqual(['승인 대기', '전송 중', '미체결', '부분 체결', '체결', '취소 중', '취소됨', '거부됨', '만료', '알 수 없음']);
    expect(['owner', 'app', 'adopted'].map((o) => en(`broker.origin.${o}`))).toEqual(['you', 'the app', 'adopted']);
    expect(['owner', 'app', 'adopted'].map((o) => ko(`broker.origin.${o}`))).toEqual(['직접', '앱', '인계됨']);
    const types = ['limit', 'market', 'loc', 'moc', 'loo', 'moo', 'other'];
    expect(types.map((x) => en(`broker.type.${x}`))).toEqual(['Limit', 'Market', 'LOC', 'MOC', 'LOO', 'MOO', 'Other']);
    expect(types.map((x) => ko(`broker.type.${x}`))).toEqual(['지정가', '시장가', 'LOC', 'MOC', 'LOO', 'MOO', '기타']);
    expect(['manual', 'semi', 'full'].map((l) => en(`broker.level.${l}`))).toEqual(['Manual', 'Semi-automatic', 'Full automatic']);
    expect(['up', 'down', 'off'].map((l) => ko(`broker.live.${l}`))).toEqual(['연결됨', '끊김', '꺼짐']);
  });

  test('a reservation line has its days and filled shares', () => {
    expect(reservationLine(brokerReservation(), en)).toBe('Buy 5 sh LOC $19.50 · 2026-12-14 to 2026-12-24 · filled 2');
    expect(reservationLine(brokerReservation({ startsOn: null, endsOn: null }), en)).toBe('Buy 5 sh LOC $19.50 · — to — · filled 2');
    expect(reservationLine(brokerReservation({ side: 'sell', type: 'moc', price: null, filledShares: 0 }), en)).toBe('Sell 5 sh MOC · 2026-12-14 to 2026-12-24 · filled 0');
  });

  test('an ask line names the order, what filled and its average price', () => {
    expect(askLine(brokerAsk(), en)).toBe('Order 1741400: Sell 10 sh TQQQ @ $60.02');
    expect(askLine(brokerAsk({ brokerOrderNo: null }), en)).toBe('Order #42: Sell 10 sh TQQQ @ $60.02');
  });

  test('the lines are worded in Korean', () => {
    expect(orderLine(brokerOrder(), ko)).toBe('매수 3주 LOC $20.00 · 체결 3주 · 체결 · 직접');
    expect(orderLine(brokerOrder({ type: 'market', price: null }), ko)).toBe('매수 3주 시장가 · 체결 3주 · 체결 · 직접');
    expect(reservationLine(brokerReservation(), ko)).toBe('매수 5주 LOC $19.50 · 2026-12-14 ~ 2026-12-24 · 체결 2주');
    expect(askLine(brokerAsk(), ko)).toBe('주문 1741400: TQQQ 10주 매도 @ $60.02');
  });
});

describe('the Broker panel tones', () => {
  test('the live connection is green when up, a warning when down and plain when off', () => {
    expect([liveTone('up'), liveTone('down'), liveTone('off')]).toEqual(['success', 'warning', 'neutral']);
  });

  test('an order that ended with nothing filled is over', () => {
    const over = (status: string, filledShares = 0) => orderIsOver({ status: status as never, filledShares });
    expect(['cancelled', 'refused', 'expired'].map((s) => over(s))).toEqual([true, true, true]);
    expect(['asked', 'sending', 'open', 'partly', 'filled', 'cancelling', 'unknown'].map((s) => over(s))).toEqual([false, false, false, false, false, false, false]);
    // A cancelled order that filled in part still brought fills.
    expect(over('cancelled', 2)).toBe(false);
  });
});
