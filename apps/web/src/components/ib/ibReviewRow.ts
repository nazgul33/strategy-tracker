// A waiting row of the IB Pending tab as its links hand it to the page, read from the tags of the view's left side: the kind saved on it
// (`saved-kind`) and the order it matches (`ib-order`).
import type { IbPendingOrderDto } from '../../api.ib.pending.types';
import type { IbOrderKind, IbSide } from '../../api.ib.types';
import type { ViewGroupWire, ViewSideWire, ViewTagWire } from '../pending/pendingViewTypes';
import type { KeepAskRow } from '../pending/useKeepAsk';

/** A waiting row as its links hand it to the page: its run, its id, the figures it shows, the kind saved on it, the order it matches and what the keep question asks about. */
export interface IbReviewRow extends KeepAskRow {
  runId: number;
  id: number;
  side: IbSide;
  shares: number;
  price: string;
  fee: number | null;
  filledOn: string;
  /** The kind the owner saved on the row (`saved-kind`); null for none. */
  orderKind: IbOrderKind | null;
  /** The order the row matches (`ib-order`); null for none. */
  order: IbPendingOrderDto | null;
}

export const tagOf = <T extends ViewTagWire['t']>(side: ViewSideWire, name: T): Extract<ViewTagWire, { t: T }> | undefined =>
  side.tags.find((tag): tag is Extract<ViewTagWire, { t: T }> => tag.t === name);

/** The order a left side matches: its `ib-order` tag without `t`; null without the tag. */
export function matchedOrderOf(side: ViewSideWire): IbPendingOrderDto | null {
  const tag = tagOf(side, 'ib-order');
  if (tag === undefined) return null;
  const { t: _t, kind, ...order } = tag;
  return { ...order, kind: kind as IbOrderKind };
}

/**
 * The left side of a line (key `L<id>`) as the row it shows, with the kind saved on it and the order it matches from its `saved-kind` and
 * `ib-order` tags. A row with no date read takes the day of its group: the view shows it there and a tick books it there, so the edit dialog
 * opens with that day.
 */
export function ibReviewRow(side: ViewSideWire, g: ViewGroupWire): IbReviewRow {
  return {
    runId: g.runId,
    id: Number(side.key.slice(1)),
    side: side.side,
    shares: side.shares,
    price: side.price ?? '',
    fee: side.fee,
    filledOn: tagOf(side, 'undated') === undefined ? side.filledOn : g.day,
    orderKind: (tagOf(side, 'saved-kind')?.kind ?? null) as IbOrderKind | null,
    order: matchedOrderOf(side),
    hasImage: side.hasImage,
    imageKept: side.imageKept,
    edited: side.edited,
  };
}

