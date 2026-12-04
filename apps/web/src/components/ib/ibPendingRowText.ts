// Pure text helpers of the waiting screenshot fills of an IB run: the rows grouped by day, a label and the order a row matches.
import type { IbPendingDto, IbPendingLabel, IbPendingOrderDto } from '../../api.ib.pending.types';
import type { IbAssumedDayDto, IbAssumedRowDto } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { isoDate, priceUsd } from '../../format';
import type { BadgeTone } from '../../viewmodels';
import { readPriceUsd } from '../vr/vrText';
import { assumedOutcomeText } from './ibAssumedText';
import { orderTypeText, rowKindText } from './ibText';

export const LABEL_TONE: Record<IbPendingLabel, BadgeTone> = {
  'as-expected': 'success',
  differs: 'warning',
  'already-booked': 'warning',
  'not-expected': 'danger',
  'no-orders': 'neutral',
  'not-checked': 'neutral',
};

export const labelText = (t: Translate, label: IbPendingLabel): string => t(`ib.pendingLabel.${label}`);

/** What a label means, or null for the one that needs no explanation. */
export const labelHint = (t: Translate, label: IbPendingLabel): string | null =>
  label === 'as-expected' ? null : t(`ib.pendingLabelHint.${label}`);

export interface PendingDayGroup {
  date: string;
  rows: IbPendingDto[];
}

/** The rows grouped by the day they are dated, oldest day first; the rows of a day keep the order they came in. */
export function groupPendingByDay(rows: readonly IbPendingDto[]): PendingDayGroup[] {
  const byDate = new Map<string, IbPendingDto[]>();
  for (const row of rows) byDate.set(row.filledOn, [...(byDate.get(row.filledOn) ?? []), row]);
  return [...byDate.keys()].sort().map((date) => ({ date, rows: byDate.get(date)! }));
}

type OrderFields = Pick<IbPendingOrderDto, 'side' | 'type' | 'kind' | 'price' | 'shares'>;

/** An order as the orders table words it, its cells in order: side, order type, shares, price, which row it is. */
export function orderLineText(t: Translate, order: OrderFields): string {
  return [
    t(order.side === 'buy' ? 'orderSideBuy' : 'orderSideSell'),
    orderTypeText(t, order.type),
    String(order.shares),
    order.price === null ? t('ib.priceMoc') : priceUsd(order.price),
    rowKindText(t, order.kind),
  ].join(' · ');
}

/** What the day's close implied for the order a row matches (one whose outcome is known). */
export const pendingOutcomeText = (t: Translate, order: IbPendingOrderDto & { outcome: NonNullable<IbPendingOrderDto['outcome']> }): string =>
  assumedOutcomeText(t, order);

/** A fill as the confirm-all summary names it: side, shares, price (as read) and date. */
export const pendingFillText = (t: Translate, row: Pick<IbPendingDto, 'side' | 'shares' | 'price' | 'filledOn'>): string =>
  t('ib.pendingRows.fillLine', {
    side: t(row.side === 'buy' ? 'orderSideBuy' : 'orderSideSell'),
    shares: row.shares,
    price: readPriceUsd(row.price),
    date: isoDate(row.filledOn),
  });

const sameOrder = (a: Pick<IbAssumedRowDto, 'side' | 'kind' | 'price' | 'shares'>, b: OrderFields): boolean =>
  a.side === b.side && a.kind === b.kind && a.price === b.price && a.shares === b.shares;

export type IbLeftWhy = 'closed-cycle' | 'settled-by-hand' | 'kind' | 'other';

/**
 * Why Confirm all as expected leaves a row, the strongest reason first; null when it books it. It books only a row that is as expected, not shown
 * as a possible duplicate, dated from the screenshot, not dated in an ended cycle, not on a day settled with "Edit and book", and whose saved
 * order kind (if any) is the matched order's own.
 */
export function leftByConfirmAllWhy(
  row: Pick<IbPendingDto, 'label' | 'dupPrice' | 'dateRead' | 'cycleClosed' | 'settledByHand' | 'orderKind'> & { order: Pick<IbPendingOrderDto, 'kind'> | null },
): IbLeftWhy | null {
  if (row.cycleClosed) return 'closed-cycle';
  if (row.settledByHand) return 'settled-by-hand';
  if (row.label !== 'as-expected' || row.dupPrice !== null || !row.dateRead) return 'other';
  return row.orderKind !== null && row.orderKind !== row.order?.kind ? 'kind' : null;
}

export const leftByConfirmAll = (row: Parameters<typeof leftByConfirmAllWhy>[0]): boolean => leftByConfirmAllWhy(row) !== null;

/** A confirm settles its day unless the order it matches is the take-profit order: that fill stands in for that order only. */
export const settlesDay = (rows: readonly IbPendingDto[]): boolean => rows.some((r) => r.order?.kind !== 'take-profit');

/**
 * The orders of a day that were assumed filled and that no waiting row of the day names as its order. A flagged day counts as
 * nothing filled (its rows only say what the close implies), so it has none.
 */
export function unmatchedFilled(day: IbAssumedDayDto, rows: readonly IbPendingDto[]): IbAssumedRowDto[] {
  if (day.flag !== null) return [];
  return day.rows.filter((o) => o.outcome === 'filled' && !rows.some((r) => r.order !== null && sameOrder(o, r.order)));
}
