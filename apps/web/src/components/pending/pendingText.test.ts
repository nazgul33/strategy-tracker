import { describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { pendingFillText, readPriceUsd } from './pendingText';

const t = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);

describe('readPriceUsd', () => {
  it('shows two decimals, or up to four when the third or fourth is not zero', () => {
    expect(readPriceUsd('443900')).toBe('$44.39');
    expect(readPriceUsd('443912')).toBe('$44.3912');
    expect(readPriceUsd('443910')).toBe('$44.391');
    expect(readPriceUsd('443901')).toBe('$44.3901');
    expect(readPriceUsd('443990')).toBe('$44.399');
    expect(readPriceUsd('440000')).toBe('$44.00');
    expect(readPriceUsd('1234567800')).toBe('$123,456.78');
    expect(readPriceUsd('1234567891')).toBe('$123,456.7891');
    expect(readPriceUsd('1')).toBe('$0.0001');
    expect(readPriceUsd('0')).toBe('$0.00');
  });

  it('shows a dash for a value that is not a whole number', () => {
    expect(readPriceUsd('')).toBe('—');
    expect(readPriceUsd('abc')).toBe('—');
  });
});

describe('pendingRowAction', () => {
  it('puts the action first in English and last in Korean', () => {
    expect(lookup('en', 'pendingRowAction', { action: 'Edit', fill: 'Buy 3' })).toBe('Edit: Buy 3');
    expect(lookup('ko', 'pendingRowAction', { action: '수정', fill: '매수 3' })).toBe('매수 3 수정');
  });
});

describe('pendingFillText', () => {
  const row = { side: 'sell' as const, shares: 2, price: '611000', filledOn: '2026-12-09' };

  it('words a fill with the strategy key given', () => {
    expect(pendingFillText(t, row, 'vr.pendingFillLine')).toBe('Sell 2 @ $61.10 on 2026-12-09');
    expect(pendingFillText(t, row, 'ib.pendingRows.fillLine')).toBe('Sell 2 @ $61.10 on 2026-12-09');
  });

  it('quotes a price in full', () => {
    expect(pendingFillText(t, { ...row, side: 'buy', price: '443912' }, 'vr.pendingFillLine')).toBe('Buy 2 @ $44.3912 on 2026-12-09');
  });
});
