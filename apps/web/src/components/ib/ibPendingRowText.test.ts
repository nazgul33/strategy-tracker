// The pure words of the waiting screenshot fills: a row's label and its hint, an order as a line, and a fill as its links name it.
import { describe, expect, it } from 'bun:test';
import type { IbPendingLabel } from '../../api.ib.pending.types';
import { lookup } from '../../i18n/catalog';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { LABEL_TONE, labelHint, labelText, orderLineText, pendingFillText } from './ibPendingRowText';

const en = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);
const LABELS = Object.keys(IB_PENDING_BY_LABEL) as IbPendingLabel[];

describe('labelText and labelHint', () => {
  it('words each of the six labels, the five that need it with a hint, in both languages', () => {
    expect(LABELS.map((label) => labelText(en, label))).toEqual(['as expected', 'differs', 'already booked', 'not expected', 'no orders that day', 'not checked yet']);
    expect(labelHint(en, 'as-expected')).toBeNull();
    for (const label of LABELS.filter((l) => l !== 'as-expected')) {
      for (const t of [en, ko]) {
        expect(labelHint(t, label)).not.toBeNull();
        expect(labelHint(t, label)).not.toContain('ib.pendingLabelHint');
        expect(labelText(t, label)).not.toContain('ib.pendingLabel');
      }
    }
    expect(labelHint(en, 'differs')).toBe('An order of that day matches, but its shares differ or it was not assumed filled.');
  });

  it('has a tone for every label', () => {
    expect(LABELS.map((label) => LABEL_TONE[label])).toEqual(['success', 'warning', 'warning', 'danger', 'neutral', 'neutral']);
  });
});

describe('orderLineText', () => {
  it('words an order as the orders table does: side, type, shares, price, which row', () => {
    expect(orderLineText(en, IB_PENDING_BY_LABEL['as-expected'].order!)).toBe('Buy · Limit on close (LOC) · 3 · $71.80 · Main buy');
    expect(orderLineText(en, { side: 'sell', type: 'moc', kind: 'reverse-sell', price: null, shares: 4 })).toBe('Sell · Market on close (MOC) · 4 · market on close · Reverse sell');
  });
});

describe('pendingFillText', () => {
  it('names a fill by its side, shares, price as read and date', () => {
    expect(pendingFillText(en, IB_PENDING_BY_LABEL['as-expected'])).toBe('Buy 3 @ $60.00 on 2026-12-07');
    expect(pendingFillText(en, { side: 'sell', shares: 2, price: '640012', filledOn: '2026-12-07' })).toBe('Sell 2 @ $64.0012 on 2026-12-07');
    expect(pendingFillText(ko, IB_PENDING_BY_LABEL['as-expected'])).toBe('2026-12-07 매수 3주 @ $60.00');
  });
});
