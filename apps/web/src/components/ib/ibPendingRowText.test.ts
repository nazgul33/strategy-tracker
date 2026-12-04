// The pure helpers of the waiting screenshot fills: which orders a confirm leaves without a row, and whether it settles the day.
import { describe, expect, it } from 'bun:test';
import type { IbPendingDto } from '../../api.ib.pending.types';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { groupPendingByDay, leftByConfirmAll, leftByConfirmAllWhy, settlesDay, unmatchedFilled } from './ibPendingRowText';

const MAIN = IB_PENDING_BY_LABEL['as-expected'];
const AVERAGE = IB_PENDING_BY_LABEL.differs;
const TAKE_PROFIT: IbPendingDto = {
  ...AVERAGE,
  id: 70,
  side: 'sell',
  shares: 6,
  order: { side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, outcome: 'uncertain', fillPrice: null },
};

const keys = (rows: { kind: string; shares: number }[]) => rows.map((r) => `${r.kind}:${r.shares}`);

describe('unmatchedFilled', () => {
  it('lists every order assumed filled when no row names an order', () => {
    expect(keys(unmatchedFilled(IB_DAY_FILLED, [IB_PENDING_BY_LABEL['not-expected']]))).toEqual(['main:3', 'average:5']);
    expect(keys(unmatchedFilled(IB_DAY_FILLED, []))).toEqual(['main:3', 'average:5']);
  });

  it('leaves out an order that a row names, whatever the row\'s label, and keeps the one that is missing', () => {
    expect(keys(unmatchedFilled(IB_DAY_FILLED, [AVERAGE]))).toEqual(['main:3']);
    expect(keys(unmatchedFilled(IB_DAY_FILLED, [MAIN, AVERAGE]))).toEqual([]);
  });

  it('does not list an order that was not assumed filled', () => {
    expect(keys(unmatchedFilled(IB_DAY_FILLED, [MAIN, AVERAGE, TAKE_PROFIT]))).toEqual([]);
  });

  it('answers none for a flagged day, whatever its rows say the close implied', () => {
    expect(IB_DAY_MISFIT.rows.some((r) => r.outcome === 'filled')).toBe(true);
    expect(unmatchedFilled(IB_DAY_MISFIT, [])).toEqual([]);
    expect(unmatchedFilled(IB_DAY_NO_CLOSE, [])).toEqual([]);
    expect(unmatchedFilled({ ...IB_DAY_FILLED, flag: 'old-cycle' }, [])).toEqual([]);
  });
});

describe('settlesDay', () => {
  it('is true for a row that matches an order other than the take-profit order, or no order', () => {
    expect(settlesDay([MAIN])).toBe(true);
    expect(settlesDay([IB_PENDING_BY_LABEL['not-expected']])).toBe(true);
    expect(settlesDay([TAKE_PROFIT, IB_PENDING_BY_LABEL['not-expected']])).toBe(true);
  });

  it('is false when every row stands in for the take-profit order', () => {
    expect(settlesDay([TAKE_PROFIT])).toBe(false);
    expect(settlesDay([TAKE_PROFIT, { ...TAKE_PROFIT, id: 71 }])).toBe(false);
  });
});

describe('leftByConfirmAllWhy', () => {
  it('names the closed cycle before every other reason', () => {
    const closed = { ...IB_PENDING_BY_LABEL['not-expected'], dupPrice: '600000', dateRead: false, cycleClosed: true };
    expect(leftByConfirmAllWhy(closed)).toBe('closed-cycle');
    expect(leftByConfirmAll(closed)).toBe(true);
    expect(leftByConfirmAllWhy({ ...MAIN, cycleClosed: true })).toBe('closed-cycle');
  });

  it('names any other reason as other, and none for a row Confirm all books', () => {
    expect(leftByConfirmAllWhy(IB_PENDING_BY_LABEL.differs)).toBe('other');
    expect(leftByConfirmAllWhy({ ...MAIN, dupPrice: '600000' })).toBe('other');
    expect(leftByConfirmAllWhy({ ...MAIN, dateRead: false })).toBe('other');
    expect(leftByConfirmAllWhy(MAIN)).toBeNull();
    expect(leftByConfirmAll(MAIN)).toBe(false);
  });
});

describe('groupPendingByDay', () => {
  it('orders the days oldest first and keeps the order of the rows within a day', () => {
    const rows = [{ ...MAIN, id: 3, filledOn: '2026-12-09' }, { ...MAIN, id: 2 }, { ...MAIN, id: 1, filledOn: '2026-12-04' }, { ...MAIN, id: 4 }];
    expect(groupPendingByDay(rows).map((g) => [g.date, g.rows.map((r) => r.id)])).toEqual([
      ['2026-12-04', [1]],
      ['2026-12-07', [2, 4]],
      ['2026-12-09', [3]],
    ]);
  });
});

describe('leftByConfirmAllWhy: settled by hand and the saved kind', () => {
  it('names a day settled by hand after the closed cycle and before every other reason', () => {
    expect(leftByConfirmAllWhy({ ...MAIN, settledByHand: true })).toBe('settled-by-hand');
    expect(leftByConfirmAllWhy({ ...IB_PENDING_BY_LABEL['not-expected'], dupPrice: '600000', settledByHand: true })).toBe('settled-by-hand');
    expect(leftByConfirmAllWhy({ ...MAIN, settledByHand: true, cycleClosed: true })).toBe('closed-cycle');
    expect(leftByConfirmAll({ ...MAIN, settledByHand: true })).toBe(true);
  });

  it('leaves a row whose saved kind is not its matched order\'s, and books one whose saved kind is', () => {
    expect(leftByConfirmAllWhy({ ...MAIN, orderKind: 'quarter' })).toBe('kind');
    expect(leftByConfirmAllWhy({ ...MAIN, orderKind: 'main' })).toBeNull();
    expect(leftByConfirmAllWhy({ ...MAIN, orderKind: null })).toBeNull();
  });

  it('a row that is not as expected is left for that reason, whatever its saved kind', () => {
    expect(leftByConfirmAllWhy({ ...IB_PENDING_BY_LABEL.differs, orderKind: 'quarter' })).toBe('other');
  });
});
