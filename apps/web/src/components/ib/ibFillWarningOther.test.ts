// takeProfitOtherWarning (decision 2), on an assumed day and on a day with orders only, and fillUnsettleWarning (decision 5).
import { describe, expect, it } from 'bun:test';

import type { IbAssumedDayDto, IbAssumedRowDto, IbOrderDto } from '../../api.ib.types';
import { lookup, type Lang } from '../../i18n/catalog';
import { IB_FILLS } from '../../testing/ibEntries';
import { fillUnsettleWarning, takeProfitOtherWarning } from './ibFillWarning';

const tr = (lang: Lang) => (key: string, params?: Record<string, string | number>) => lookup(lang, key, params);
const en = tr('en');
const ko = tr('ko');

const row = (over: Partial<IbAssumedRowDto>): IbAssumedRowDto => ({
  side: 'sell',
  type: 'limit',
  kind: 'take-profit',
  price: '730400',
  shares: 6,
  remarks: [],
  outcome: 'not-filled',
  fillPrice: null,
  feeCents: null,
  place: null,
  seen: null,
  ...over,
});

const quarter = (over: Partial<IbAssumedRowDto> = {}) =>
  row({ type: 'loc', kind: 'quarter', price: '718100', outcome: 'filled', fillPrice: '600000', ...over });

const day = (rows: IbAssumedRowDto[], over: Partial<IbAssumedDayDto> = {}): IbAssumedDayDto => ({
  date: '2026-12-07',
  close: '600000',
  high: '612000',
  flag: null,
  open: true,
  rows,
  ...over,
});

const TYPED = { side: 'sell', orderKind: 'take-profit', filledOn: '2026-12-07', shares: 6, price: '60.00' };
describe('takeProfitOtherWarning', () => {
  const warn = (days: IbAssumedDayDto[], over: Partial<typeof TYPED> = {}) => takeProfitOtherWarning(en, days, { ...TYPED, ...over });

  it('shows for a typed take-profit sell while the filled quarter sell has its shares and the take-profit row did not fill', () => {
    expect(warn([day([row({}), quarter()])])).toBe(
      'On 2026-12-07 the take-profit order is not assumed filled, but the Sell · Limit on close (LOC) · 6 · $71.81 · Quarter sell is, for the same 6 shares. If this fill answers that order, choose its kind instead: as a take-profit it is counted next to that assumed sell, and the shares are counted twice.',
    );
  });

  it('shows when the take-profit row is uncertain, filled for other shares or stood in for by a booked fill', () => {
    expect(warn([day([row({ outcome: 'uncertain' }), quarter()])])).not.toBeNull();
    expect(warn([day([row({ outcome: 'filled', fillPrice: '730400', shares: 5 }), quarter()])])).not.toBeNull();
    expect(warn([day([row({ outcome: 'booked' }), quarter()])])).not.toBeNull();
  });

  it('does not show when the take-profit row filled for those shares, on a flagged or unlisted day, without a filled sell of the shares, or for a buy, another kind or no number', () => {
    expect(warn([day([row({ outcome: 'filled', fillPrice: '730400' }), quarter()])])).toBeNull();
    expect(warn([day([row({}), quarter()], { flag: 'misfit' })])).toBeNull();
    expect(warn([day([row({}), quarter()])], { filledOn: '2026-12-08' })).toBeNull();
    expect(warn([day([row({}), quarter({ outcome: 'not-filled', fillPrice: null })])])).toBeNull();
    expect(warn([day([row({}), quarter({ shares: 5 })])])).toBeNull();
    const days = [day([row({}), quarter()])];
    expect(warn(days, { side: 'buy' })).toBeNull();
    expect(warn(days, { orderKind: 'quarter' })).toBeNull();
    expect(warn(days, { orderKind: '' })).toBeNull();
    expect(warn(days, { shares: Number.NaN })).toBeNull();
  });

  it('names the order whose fill price or price equals the typed price among two, else the first sent', () => {
    const first = quarter({ price: '718100', fillPrice: '600000' });
    const second = row({ type: 'moc', kind: 'reverse-sell', price: null, outcome: 'filled', fillPrice: '640000' });
    const days = [day([row({}), first, second])];
    expect(warn(days, { price: '64.00' })).toContain('market on close');
    expect(warn(days, { price: '60.00' })).toContain('$71.81');
    expect(warn(days, { price: '55.00' })).toContain('$71.81');
    expect(warn(days, { price: 'abc' })).toContain('$71.81');
    expect(warn([day([row({}), second, first])], { price: '60.00' })).toContain('$71.81');
    expect(warn([day([row({}), second, first])], { price: '99.00' })).toContain('market on close');
    // The typed price is matched against an order price too.
    const other = quarter({ price: '700000', fillPrice: '600000' });
    expect(warn([day([row({}), first, other])], { price: '70' })).toContain('$70.00');
  });
});

const order = (over: Partial<IbOrderDto>): IbOrderDto => ({ side: 'sell', type: 'loc', kind: 'quarter', price: '331000', shares: 25, remarks: [], ...over });
const TAKE_PROFIT = order({ type: 'limit', kind: 'take-profit', price: '362000', shares: 75 });
const QUARTER = order({});
const DAY = '2026-12-09';
const ORDER_TYPED = { side: 'sell', orderKind: 'take-profit', filledOn: DAY, shares: 25, price: '33.10' };
const orders = (...rows: IbOrderDto[]) => [{ date: DAY, orders: rows }];

describe('takeProfitOtherWarning on a day with orders and no assumed day', () => {
  const warn = (days: readonly { date: string; orders: readonly IbOrderDto[] }[], over: Partial<typeof ORDER_TYPED> = {}) =>
    takeProfitOtherWarning(en, [], { ...ORDER_TYPED, ...over }, days);

  it('a take-profit sell typed on the order day with a quarter sell of the same shares and a take-profit of other shares warns', () => {
    expect(warn(orders(TAKE_PROFIT, QUARTER))).toBe(
      'On 2026-12-09 the Sell · Limit on close (LOC) · 25 · $33.10 · Quarter sell was sent for the same 25 shares, and the take-profit order is for other shares or was not sent. If this fill answers that order, choose its kind instead: as a take-profit it may be counted next to that order once the day is counted, and the shares counted twice.',
    );
    expect(warn(orders(QUARTER))).not.toBeNull();
  });

  it('no warning when the take-profit order has the typed shares, no other sell has them or there are no orderDays, for a buy or another kind, or on an assumed day', () => {
    expect(warn(orders(order({ ...TAKE_PROFIT, shares: 25 }), QUARTER))).toBeNull();
    expect(warn(orders(TAKE_PROFIT, order({ shares: 24 })))).toBeNull();
    expect(warn(orders(TAKE_PROFIT, order({ side: 'buy', kind: 'main' })))).toBeNull();
    expect(warn([])).toBeNull();
    expect(warn([{ date: '2026-12-10', orders: [TAKE_PROFIT, QUARTER] }])).toBeNull();
    expect(takeProfitOtherWarning(en, [], ORDER_TYPED)).toBeNull();
    expect(warn(orders(TAKE_PROFIT, QUARTER), { side: 'buy' })).toBeNull();
    expect(warn(orders(TAKE_PROFIT, QUARTER), { orderKind: 'quarter' })).toBeNull();
    // An assumed day is left to its own warning.
    const assumed = { date: DAY, close: '1', high: null, flag: 'misfit', open: true, rows: [] } as unknown as IbAssumedDayDto;
    expect(takeProfitOtherWarning(en, [assumed], ORDER_TYPED, orders(TAKE_PROFIT, QUARTER))).toBeNull();
  });

  it('names the order whose price equals the typed price among two, else the first sent', () => {
    const reverse = order({ type: 'moc', kind: 'reverse-sell', price: null });
    expect(warn(orders(TAKE_PROFIT, QUARTER, reverse), { price: '33.10' })).toContain('$33.10');
    expect(warn(orders(TAKE_PROFIT, reverse, QUARTER), { price: '33.10' })).toContain('$33.10');
    expect(warn(orders(TAKE_PROFIT, reverse, QUARTER), { price: '40' })).toContain('market on close');
  });
});

describe('takeProfitOtherWarning in Korean', () => {
  it('words both texts, of an assumed day and of a day with orders only, with the same parts', () => {
    const assumed = takeProfitOtherWarning(ko, [day([row({}), quarter()])], TYPED)!;
    expect(assumed).toStartWith('2026-12-07에는 익절 주문이 체결로 가정되지 않았지만 같은 6주의 ');
    expect(assumed).toContain('은(는) 체결로 가정되어 있습니다.');
    const sent = takeProfitOtherWarning(ko, [], ORDER_TYPED, orders(TAKE_PROFIT, QUARTER))!;
    expect(sent).toStartWith('2026-12-09에 같은 25주로 ');
    expect(sent).toContain(' 주문을 보냈고, 익절 주문은 주식 수가 다르거나 보내지 않았습니다.');
  });
});

describe('fillUnsettleWarning', () => {
  const fill = IB_FILLS[0]!;
  const settled = [{ date: '2026-12-08', fillIds: [12] }];
  const kept = { filledOn: '2026-12-08', orderKind: 'main' };
  const warn = (chosen: Parameters<typeof fillUnsettleWarning>[3], days = settled) => fillUnsettleWarning(en, days, fill, chosen);

  it('warns for a delete, a new date and a kind changed to take-profit of the only fill of a settled-by-fills day', () => {
    const text = '2026-12-08 is settled only by this fill. Without it the day goes back on assumed fills: its orders are assumed from its close.';
    expect(warn('delete')).toBe(text);
    expect(warn({ ...kept, filledOn: '2026-12-09' })).toBe(text);
    expect(warn({ ...kept, orderKind: 'take-profit' })).toBe(text);
    expect(fillUnsettleWarning(ko, settled, fill, 'delete')).toStartWith('2026-12-08은(는) 이 체결로만 확정되어 있습니다.');
  });

  it('does not warn when the edit keeps the fill on the day or changes another kind', () => {
    expect(warn(kept)).toBeNull();
    expect(warn({ ...kept, orderKind: 'quarter' })).toBeNull();
    expect(warn({ ...kept, orderKind: '' })).toBeNull();
  });

  it('does not warn for a second fill of the day, another fill, another day or no list', () => {
    expect(warn('delete', [{ date: '2026-12-08', fillIds: [12, 13] }])).toBeNull();
    expect(warn('delete', [{ date: '2026-12-08', fillIds: [13] }])).toBeNull();
    expect(warn('delete', [{ date: '2026-12-09', fillIds: [12] }])).toBeNull();
    expect(warn('delete', [])).toBeNull();
  });
});
