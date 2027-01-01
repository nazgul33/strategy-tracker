import type { IbFixedDayDto, IbFixedPartDto, IbOrderDto, IbPlanDto, IbRunDetailDto } from '../api.ib.types';
import { IB_DETAIL, IB_ORDERS } from './ib';

export const withPlan = (plan: IbPlanDto): IbRunDetailDto => ({ ...IB_DETAIL, plan });
export const resend = { method: 'POST' as const, url: '/api/ib/runs/5/resend', status: 200, json: { logId: 31, sent: true, delivered: true } as unknown };

export const ibPart = (part: IbFixedPartDto['part'], orders: IbOrderDto[] | null): IbFixedPartDto => ({
  part,
  orders,
  price: { price: '600000', source: 'premarket', at: null, candle: null },
  fixedAt: 1_796_722_200,
});

/** Both parts of 2026-12-08 as sent: `IB_ORDERS`, the take-profit as the limit part. */
export const ibFixed = (over: Partial<IbFixedDayDto> = {}): IbFixedDayDto => ({
  date: '2026-12-08',
  parts: [ibPart('limit', IB_ORDERS.filter((o) => o.type === 'limit')), ibPart('close', IB_ORDERS.filter((o) => o.type !== 'limit'))],
  differs: [],
  cancelled: null,
  ...over,
});
