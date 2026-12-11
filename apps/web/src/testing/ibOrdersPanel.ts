import type { IbPlanDto, IbRunDetailDto } from '../api.ib.types';
import { IB_DETAIL } from './ib';

export const withPlan = (plan: IbPlanDto): IbRunDetailDto => ({ ...IB_DETAIL, plan });
export const resend = { method: 'POST' as const, url: '/api/ib/runs/5/resend', status: 200, json: { logId: 31, sent: true, delivered: true } as unknown };

export const reference = { method: 'POST' as const, url: '/api/ib/runs/5/reference', status: 200, json: { outcome: 'stored', resent: false } as unknown };
