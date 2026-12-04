// takeProfitOtherWarning (decision 2) and fillUnsettleWarning (decision 5).
import { describe, expect, it } from 'bun:test';

import type { IbAssumedDayDto, IbAssumedRowDto } from '../../api.ib.types';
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

  it('words the Korean text with the same parts', () => {
    const text = takeProfitOtherWarning(ko, [day([row({}), quarter()])], TYPED)!;
    expect(text).toStartWith('2026-12-07에는 익절 주문이 체결로 가정되지 않았지만 같은 6주의 ');
    expect(text).toContain('은(는) 체결로 가정되어 있습니다.');
  });

  it('shows when the take-profit row is uncertain, filled for other shares or stood in for by a booked fill', () => {
    expect(warn([day([row({ outcome: 'uncertain' }), quarter()])])).not.toBeNull();
    expect(warn([day([row({ outcome: 'filled', fillPrice: '730400', shares: 5 }), quarter()])])).not.toBeNull();
    expect(warn([day([row({ outcome: 'booked' }), quarter()])])).not.toBeNull();
  });

  it('does not show when the take-profit row filled for those shares', () => {
    expect(warn([day([row({ outcome: 'filled', fillPrice: '730400' }), quarter()])])).toBeNull();
  });

  it('does not show on a flagged day, on a day that is not listed, or when the other sell is not filled or has other shares', () => {
    expect(warn([day([row({}), quarter()], { flag: 'misfit' })])).toBeNull();
    expect(warn([day([row({}), quarter()])], { filledOn: '2026-12-08' })).toBeNull();
    expect(warn([day([row({}), quarter({ outcome: 'not-filled', fillPrice: null })])])).toBeNull();
    expect(warn([day([row({}), quarter({ shares: 5 })])])).toBeNull();
  });

  it('does not show for a buy, for another kind or for shares that are not a number', () => {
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
  });

  it('matches the typed price against an order price too', () => {
    const first = quarter({ price: '718100', fillPrice: '600000' });
    const second = quarter({ price: '700000', fillPrice: '600000' });
    expect(warn([day([row({}), first, second])], { price: '70' })).toContain('$70.00');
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
