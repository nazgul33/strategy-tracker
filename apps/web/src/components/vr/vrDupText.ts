// What a waiting row's possible-duplicate badge says: one text per kind of mark, the old text for a row stored before kinds were kept.
import type { VrPendingDto } from '../../api.vr.types';
import type { Translate } from '../../errortext';
import { isoDate } from '../../format';
import { readPriceUsd } from '../pending/pendingText';

export function vrDupText(t: Translate, r: Pick<VrPendingDto, 'dupPrice'> & { dupOf?: VrPendingDto['dupOf'] }): string | null {
  const d = r.dupOf;
  if (d != null && d.kind !== null && (d.on !== null || d.kind === 'impossible') && d.shares !== null) {
    const params = {
      shares: d.shares,
      price: readPriceUsd(d.price),
      date: d.on === null ? '' : isoDate(d.on),
      orderPrice: d.orderPrice === null ? '' : readPriceUsd(d.orderPrice),
      order: d.orderPrice === null ? '' : t('vr.pendingDupOrder', { price: readPriceUsd(d.orderPrice) }),
    };
    const key = { booked: 'Booked', waiting: 'Waiting', rejected: 'Rejected', twin: 'Twin', 'near-day': 'NearDay', impossible: 'Impossible' }[d.kind];
    return t(`vr.pendingDup${key}`, params);
  }
  return r.dupPrice === null ? null : t('vr.pendingPossibleDuplicate', { price: readPriceUsd(r.dupPrice) });
}
