// Early-day fixtures of an IB run (wire-shaped, like testing/ib.ts): the take-profit of the plan's day, 2026-12-08, shown reached by a stored candle.
// New York is on standard time: 10:00 is 15:00Z, 17:30 is 22:30Z.
import type { IbEarlyDto, IbSeenDto } from '../api.ib.types';
import { IB_ORDERS } from './ib';

type CandleSeen = Extract<IbSeenDto, { by: 'candle' }>;

/** The candle of 10:00 New York on 2026-12-08, in the regular session. */
export const SEEN_1000: CandleSeen = { by: 'candle', at: '2026-12-08T15:00:00.000Z', session: 'regular' };
/** The candle of 17:30 New York on 2026-12-08, after hours. */
export const SEEN_1730: CandleSeen = { by: 'candle', at: '2026-12-08T22:30:00.000Z', session: 'post' };
/** The candle of 04:00 New York on 2026-12-08, in the pre-market. */
export const SEEN_0400: CandleSeen = { by: 'candle', at: '2026-12-08T09:00:00.000Z', session: 'pre' };

const TAKE_PROFIT = IB_ORDERS.find((o) => o.kind === 'take-profit')!;

/** An early day: the plan's take-profit reached at 10:00 and assumed filled. */
export function ibEarly(over: Partial<IbEarlyDto> = {}): IbEarlyDto {
  return { date: '2026-12-08', order: TAKE_PROFIT, seen: SEEN_1000, place: 'before-close', why: 'assumed', ...over };
}
