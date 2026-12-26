import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { HeldBucketDto, OrderDto } from '../../api.types';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// The orders a booking can match: open or stale (the same rule the pending rows use).
const LIVE = ['open', 'stale'];

/**
 * The held buckets with the day's sell target and stop; no order-match tag, a manual fill has no screenshot order.
 * Of several orders of one kind for a bucket the lowest id is shown: the order booking flips for a typed fill
 * (`ownOrder` in `apps/server/src/domain/mr/sell-attribute.ts`). A manual fill is untyped and booking then picks
 * by the price fit (`matchForcedLeg`), which can differ with two orders of one kind on one day; the dialog
 * does not know the price when the bucket is chosen.
 */
export function withDayOrders(held: HeldBucketDto[], orders: OrderDto[]): HeldBucketDto[] {
  const first = new Map<string, OrderDto>();
  for (const o of orders) {
    const key = `${o.bucketIdx}:${o.kind}`;
    const seen = first.get(key);
    if (LIVE.includes(o.status) && (!seen || o.id < seen.id)) first.set(key, o);
  }
  return held.map((b) => ({ ...b, target: first.get(`${b.index}:sell_loc`)?.limitPrice ?? null, stop: first.get(`${b.index}:stop_sell`)?.limitPrice ?? null }));
}

/** The run's orders of `date`, read while `enabled`; null until read, for another date, and when the read fails. */
export function useDayOrders(runId: number, date: string, enabled: boolean): OrderDto[] | null {
  const [read, setRead] = useState<{ date: string; orders: OrderDto[] } | null>(null);
  useEffect(() => {
    if (!enabled || !ISO_DATE.test(date)) return;
    let live = true;
    api.listOrders(runId, date).then(
      (orders) => live && setRead({ date, orders }),
      () => live && setRead(null),
    );
    return () => {
      live = false;
    };
  }, [runId, date, enabled]);
  return enabled && read !== null && read.date === date ? read.orders : null;
}
