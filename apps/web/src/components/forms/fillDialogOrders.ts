import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { HeldBucketDto, OrderDto } from '../../api.types';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// The orders a booking can match: open or stale (the same rule the pending rows use).
const LIVE = ['open', 'stale'];

// The one order shown for a kind: an open one over a stale one, then the later plan.
function shown(orders: OrderDto[], kind: OrderDto['kind']): OrderDto | undefined {
  return orders.filter((o) => o.kind === kind).sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open') || b.id - a.id)[0];
}

/** The held buckets with the day's sell target and stop; no order-match tag, a manual fill has no screenshot order. */
export function withDayOrders(held: HeldBucketDto[], orders: OrderDto[]): HeldBucketDto[] {
  return held.map((b) => {
    const day = orders.filter((o) => o.bucketIdx === b.index && LIVE.includes(o.status));
    return { ...b, target: shown(day, 'sell_loc')?.limitPrice ?? null, stop: shown(day, 'stop_sell')?.limitPrice ?? null };
  });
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
