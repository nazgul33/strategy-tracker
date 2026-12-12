// Waiting screenshot fills of an IB run (wire-shaped: prices are myriadth strings, a fee is cents). Pure data.
// The day is 2026-12-07, the order day 2026-12-08 (`IB_DETAIL`), so a row dated 2026-12-09 is dated after today.
import type { IbPendingDto, IbPendingLabel, IbPendingOrderDto } from '../api.ib.pending.types';

const ORDER_MAIN: IbPendingOrderDto = { side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000' };
const ORDER_AVERAGE: IbPendingOrderDto = { side: 'buy', type: 'loc', kind: 'average', price: '608600', shares: 5, outcome: 'filled', fillPrice: '600000' };
const ORDER_BOOKED: IbPendingOrderDto = { side: 'buy', type: 'loc', kind: 'ladder', price: '555500', shares: 1, outcome: 'filled', fillPrice: '555500' };

const base = {
  captureId: 9,
  fee: null,
  filledOn: '2026-12-07',
  dateRead: true,
  dateAfterToday: false,
  dupPrice: null,
  hasImage: true,
  imageKept: false,
  edited: false,
  createdAt: '2026-12-08 08:00:00',
  order: null,
  cycleClosed: false,
  orderKind: null,
  bookKind: null,
  settledByHand: false,
  grownFrom: null,
} satisfies Partial<IbPendingDto>;

/** One row per label: 41 as expected, 42 differs, 43 already booked, 44 not expected, 45 no orders, 46 not checked. */
export const IB_PENDING_BY_LABEL: Record<IbPendingLabel, IbPendingDto> = {
  'as-expected': { ...base, id: 41, side: 'buy', shares: 3, price: '600000', orderPrice: '718000', label: 'as-expected', order: ORDER_MAIN, bookKind: 'main' },
  differs: { ...base, id: 42, side: 'buy', shares: 4, price: '600000', orderPrice: '608600', label: 'differs', order: ORDER_AVERAGE, bookKind: 'average' },
  'already-booked': { ...base, id: 43, side: 'buy', shares: 1, price: '555500', orderPrice: '555500', label: 'already-booked', order: ORDER_BOOKED, bookKind: 'ladder' },
  'not-expected': { ...base, id: 44, side: 'sell', shares: 2, price: '640000', orderPrice: null, label: 'not-expected' },
  'no-orders': { ...base, id: 45, side: 'buy', shares: 2, price: '600000', orderPrice: null, filledOn: '2026-12-04', label: 'no-orders' },
  'not-checked': { ...base, id: 46, side: 'buy', shares: 2, price: '600000', orderPrice: null, filledOn: '2026-12-05', label: 'not-checked' },
};

/** What a confirm of an as-expected row that books the main order sends as `seen` (rows 41 and 50). */
export const SEEN_AS_EXPECTED_MAIN = { label: 'as-expected', kind: 'main', marked: false } as const;

/** As expected, but it may duplicate a fill booked since the row arrived (the price of that fill). */
export const IB_PENDING_MARKED: IbPendingDto = { ...IB_PENDING_BY_LABEL['as-expected'], id: 47, dupPrice: '600000' };

/** The screenshot showed no date: the reading day was used, so confirm all leaves it. */
export const IB_PENDING_UNDATED: IbPendingDto = { ...IB_PENDING_BY_LABEL['as-expected'], id: 48, dateRead: false, fee: 9 };

/** Dated after the order day, so it cannot be confirmed. */
export const IB_PENDING_FUTURE: IbPendingDto = {
  ...base,
  id: 49,
  captureId: 10,
  side: 'buy',
  shares: 3,
  price: '600000',
  orderPrice: null,
  filledOn: '2026-12-09',
  dateAfterToday: true,
  label: 'no-orders',
  createdAt: '2026-12-08 08:05:00',
};

/** As expected, after the owner changed its shares: not part of `IB_PENDING`. */
export const IB_PENDING_EDITED: IbPendingDto = { ...IB_PENDING_BY_LABEL['as-expected'], id: 50, shares: 2, edited: true };

/** Dated in a cycle that has ended: no Confirm button, not part of `IB_PENDING`. */
export const IB_PENDING_CLOSED: IbPendingDto = { ...IB_PENDING_BY_LABEL['as-expected'], id: 51, filledOn: '2026-12-03', cycleClosed: true };

/** The fields of a "Confirm all" answer that a press with nothing to say about the end of a cycle or the lock leaves empty. */
export const CONFIRM_ALL_QUIET = { skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null } as const;

/** Every fixture row in the order the server lists them: by day, then id. */
export const IB_PENDING: IbPendingDto[] = [
  IB_PENDING_BY_LABEL['no-orders'],
  IB_PENDING_BY_LABEL['not-checked'],
  IB_PENDING_BY_LABEL['as-expected'],
  IB_PENDING_BY_LABEL.differs,
  IB_PENDING_BY_LABEL['already-booked'],
  IB_PENDING_BY_LABEL['not-expected'],
  IB_PENDING_MARKED,
  IB_PENDING_UNDATED,
  IB_PENDING_FUTURE,
];

/** The labels of an upload that took in one row of each. */
export const IB_LABEL_COUNTS: Record<IbPendingLabel, number> = {
  'as-expected': 1,
  differs: 1,
  'already-booked': 1,
  'not-expected': 1,
  'no-orders': 1,
  'not-checked': 1,
};

export const NO_LABELS: Record<IbPendingLabel, number> = {
  'as-expected': 0,
  differs: 0,
  'already-booked': 0,
  'not-expected': 0,
  'no-orders': 0,
  'not-checked': 0,
};
