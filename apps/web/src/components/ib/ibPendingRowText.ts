// Pure text helpers of the waiting screenshot fills of an IB run: a row's label, an order as a line of words and a fill named in a sentence.
import type { IbPendingLabel, IbPendingOrderDto } from '../../api.ib.pending.types';
import type { IbSide } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { priceUsd } from '../../format';
import type { BadgeTone } from '../../viewmodels';
import { pendingFillText as fillText } from '../pending/pendingText';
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

/** A fill as a row's links name it: side, shares, price (as read) and date. */
export const pendingFillText = (t: Translate, row: { side: IbSide; shares: number; price: string; filledOn: string }): string =>
  fillText(t, row, 'ib.pendingRows.fillLine');
