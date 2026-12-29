import type { OrderDto } from '../../api';

export type ChainMark = { role: 'last'; since: string; days: number } | { role: 'earlier'; next: string };
export interface OrderRow {
  order: OrderDto;
  chain: ChainMark | null;
}
export interface OrderDayCounts {
  open: number;
  filled: number;
  cancelled: number;
  notFilled: number;
  placedAgain: number;
}
export interface OrderDay {
  date: string;
  rows: OrderRow[];
  counts: OrderDayCounts;
}

const dateOf = (o: OrderDto) => o.tradeDate.slice(0, 10);
const keyOf = (o: OrderDto) => `${o.bucketIdx}|${o.kind}|${o.shares}|${o.limitPrice}`;

/** Newest date first; inside a day by id ascending. `date` is `tradeDate.slice(0, 10)`. */
export function orderDays(orders: readonly OrderDto[]): OrderDay[] {
  const byDate = new Map<string, OrderDto[]>();
  for (const order of orders) {
    const day = byDate.get(dateOf(order));
    if (day) day.push(order);
    else byDate.set(dateOf(order), [order]);
  }
  const dates = [...byDate.keys()].sort();
  const byDay = dates.map((date) => byDate.get(date)!);
  const keys = byDay.map((day) => new Set(day.map(keyOf)));
  const unfilled = byDay.map((day) => new Set(day.filter((o) => o.status !== 'filled').map(keyOf)));
  // The order of `key` on day i is the one of day i-1 placed again. Days are the run's order days, not the calendar's.
  const repeats = (key: string, i: number) => i > 0 && i < dates.length && keys[i].has(key) && unfilled[i - 1].has(key);

  const chainOf = (order: OrderDto, i: number): ChainMark | null => {
    const key = keyOf(order);
    let start = i;
    while (repeats(key, start)) start -= 1;
    let end = i;
    if (order.status !== 'filled') while (repeats(key, end + 1)) end += 1;
    const days = end - start + 1;
    if (days < 2) return null;
    return i === end ? { role: 'last', since: dates[start], days } : { role: 'earlier', next: dates[i + 1] };
  };

  return dates
    .map((date, i) => {
      const rows = byDay[i]
        .sort((a, b) => a.id - b.id)
        .map((order) => ({ order, chain: chainOf(order, i) }));
      return { date, rows, counts: countsOf(rows) };
    })
    .reverse();
}

function countsOf(rows: readonly OrderRow[]): OrderDayCounts {
  const counts: OrderDayCounts = { open: 0, filled: 0, cancelled: 0, notFilled: 0, placedAgain: 0 };
  for (const { order, chain } of rows) {
    if (order.status !== 'stale') counts[order.status] += 1;
    else if (chain?.role === 'earlier') counts.placedAgain += 1;
    else counts.notFilled += 1;
  }
  return counts;
}
