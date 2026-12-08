// takeProfitOtherWarning on a day that has orders but no assumed day yet: the order day and the day not counted yet.
import { describe, expect, it } from 'bun:test';

import type { IbAssumedDayDto, IbOrderDto } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { takeProfitOtherWarning } from './ibFillWarning';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const order = (over: Partial<IbOrderDto>): IbOrderDto => ({ side: 'sell', type: 'loc', kind: 'quarter', price: '331000', shares: 25, remarks: [], ...over });
const TAKE_PROFIT = order({ type: 'limit', kind: 'take-profit', price: '362000', shares: 75 });
const QUARTER = order({});
const DAY = '2026-12-09';
const TYPED = { side: 'sell', orderKind: 'take-profit', filledOn: DAY, shares: 25, price: '33.10' };
const orders = (...rows: IbOrderDto[]) => [{ date: DAY, orders: rows }];

describe('takeProfitOtherWarning on a day with orders and no assumed day', () => {
  const warn = (days: readonly { date: string; orders: readonly IbOrderDto[] }[], over: Partial<typeof TYPED> = {}) =>
    takeProfitOtherWarning(en, [], { ...TYPED, ...over }, days);

  it('a take-profit sell typed on the order day with a quarter sell of the same shares and a take-profit of other shares warns', () => {
    expect(warn(orders(TAKE_PROFIT, QUARTER))).toBe(
      'On 2026-12-09 the Sell · Limit on close (LOC) · 25 · $33.10 · Quarter sell was sent for the same 25 shares, and the take-profit order is for other shares or was not sent. If this fill answers that order, choose its kind instead: as a take-profit it may be counted next to that order once the day is counted, and the shares counted twice.',
    );
    expect(warn(orders(QUARTER))).not.toBeNull();
  });

  it('words the Korean text with the same parts', () => {
    const text = takeProfitOtherWarning(ko, [], TYPED, orders(TAKE_PROFIT, QUARTER))!;
    expect(text).toStartWith('2026-12-09에 같은 25주로 ');
    expect(text).toContain(' 주문을 보냈고, 익절 주문은 주식 수가 다르거나 보내지 않았습니다.');
  });

  it('the same on the day not counted yet (closePendingDay.book)', () => {
    const book = [{ date: '2026-12-08', orders: [TAKE_PROFIT, QUARTER] }];
    expect(takeProfitOtherWarning(en, [], { ...TYPED, filledOn: '2026-12-08' }, book)).toContain('On 2026-12-08 the ');
  });

  it('no warning when the take-profit order has the typed shares, when no other sell has them, or without orderDays', () => {
    expect(warn(orders(order({ ...TAKE_PROFIT, shares: 25 }), QUARTER))).toBeNull();
    expect(warn(orders(TAKE_PROFIT, order({ shares: 24 })))).toBeNull();
    expect(warn(orders(TAKE_PROFIT, order({ side: 'buy', kind: 'main' })))).toBeNull();
    expect(warn([])).toBeNull();
    expect(warn([{ date: '2026-12-10', orders: [TAKE_PROFIT, QUARTER] }])).toBeNull();
    expect(takeProfitOtherWarning(en, [], TYPED)).toBeNull();
  });

  it('no warning for a buy, for another kind, or on a day that has an assumed day (its own warning decides)', () => {
    expect(warn(orders(TAKE_PROFIT, QUARTER), { side: 'buy' })).toBeNull();
    expect(warn(orders(TAKE_PROFIT, QUARTER), { orderKind: 'quarter' })).toBeNull();
    const assumed = { date: DAY, close: '1', high: null, flag: 'misfit', open: true, rows: [] } as unknown as IbAssumedDayDto;
    expect(takeProfitOtherWarning(en, [assumed], TYPED, orders(TAKE_PROFIT, QUARTER))).toBeNull();
  });

  it('names the order whose price equals the typed price among two, else the first sent', () => {
    const reverse = order({ type: 'moc', kind: 'reverse-sell', price: null });
    expect(warn(orders(TAKE_PROFIT, QUARTER, reverse), { price: '33.10' })).toContain('$33.10');
    expect(warn(orders(TAKE_PROFIT, reverse, QUARTER), { price: '33.10' })).toContain('$33.10');
    expect(warn(orders(TAKE_PROFIT, reverse, QUARTER), { price: '40' })).toContain('market on close');
  });
});
