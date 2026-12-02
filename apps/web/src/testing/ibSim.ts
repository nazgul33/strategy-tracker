// Fixtures of an Infinite Buying simulation (wire-shaped, like testing/ib.ts): SOXL from 2025-01-02, a pool of $10,000.00, three cycles
// (two finished, the third open at the end); cycle 1 has 23 days, cycle 2 has 2, cycle 3 has 1. Pure data, no runtime imports.
import type { IbSimCycleDto, IbSimDayDetailDto, IbSimDayDto, IbSimDto } from '../api.ib.sim.types';
import { IB_EXPLAIN, IB_PLAN, IB_SETTINGS } from './ib';
import { IB_DAY_FILLED } from './ibAssumed';

export const SIM_DAY_COUNTS: Record<number, number> = { 1: 23, 2: 2, 3: 1 };

const pad = (n: number): string => String(n).padStart(2, '0');

/** The n-th day (from 0) of a cycle: cycle 1 starts 2025-03-01, cycle 2 on 2025-04-01 and cycle 3 on 2025-05-01. */
export const simDate = (seq: number, n: number): string => `2025-0${seq + 2}-${pad(n + 1)}`;

export function simDay(seq: number, n: number, over: Partial<IbSimDayDto> = {}): IbSimDayDto {
  return {
    date: simDate(seq, n), cycleSeq: seq, kind: n === 0 ? 'first-buy' : 'first-half', reverseDay: 0, t: '0.966', refPrice: '263100', refSource: 'premarket',
    candles: '30m', close: '259000', filled: { bought: 9, sold: 0, takeProfit: { outcome: 'uncertain' } }, shares: 9 + n, avg: '263700',
    cashCents: 975_827 - n * 100, flag: null, ...over,
  };
}

export const simDays = (seq: number): IbSimDayDto[] => Array.from({ length: SIM_DAY_COUNTS[seq] ?? 0 }, (_, n) => simDay(seq, n));

const CYCLE = { splits: 40, volatilityPpm: 200_000, costPpm: 700, poolCents: 1_000_000, surplusCents: 0, feesCents: 1_840, reverseDays: 0 } as const;

export const SIM_CYCLES: IbSimCycleDto[] = [
  { ...CYCLE, seq: 1, startDate: '2025-03-01', endDate: '2025-03-23', days: 23, highestT: '9.412', resultCents: 41_275, ended: true },
  {
    ...CYCLE, seq: 2, startDate: '2025-04-01', endDate: '2025-04-02', days: 2, highestT: '40.000', reverseDays: 31, feesCents: 7_115, surplusCents: 12_345,
    resultCents: -65_520, ended: true,
  },
  { ...CYCLE, seq: 3, startDate: '2025-05-01', endDate: null, days: 1, highestT: '11.208', feesCents: 670, resultCents: -10_830, ended: false },
];

export const SIM_1: IbSimDto = {
  id: 12, createdAt: '2026-12-01T10:00:00Z', ticker: 'SOXL', from: '2025-03-01', to: '2025-05-01', firstDay: '2025-03-01', lastDay: '2025-05-01',
  settings: { ...IB_SETTINGS, splits: 40, poolCents: 1_000_000, volatilityPpm: 200_000, takeProfitPpm: 200_000, takeProfitType: 'normal' },
  costPpm: 700, engineVersion: 4,
  figures: {
    endValueCents: 1_291_430, resultCents: 291_430, cycles: 3, cyclesEnded: 2, days: 26, deepestLossCents: -234_000, deepestLossOn: '2025-04-08',
    reverseDays: 31, feesCents: 18_420, first30mDay: '2025-04-01',
  },
  stopReason: null, stoppedOn: null, cycles: SIM_CYCLES,
};

const { orders: _orders, explain: _explain, ...PLAN_STATE } = IB_PLAN;

/** A day opened: the plan's state, its orders as assumed (the filled day of testing/ibAssumed.ts) and the explanation. */
export function simDetail(day: IbSimDayDto, over: Partial<IbSimDayDetailDto> = {}): IbSimDayDetailDto {
  return {
    ...day,
    state: { ...PLAN_STATE, cycleSeq: day.cycleSeq, ref: day.refPrice === null ? null : { price: day.refPrice, source: 'premarket' } },
    orders: IB_PLAN.orders,
    explain: IB_EXPLAIN,
    assumed: { ...IB_DAY_FILLED, date: day.date },
    assumedExplain: [{ code: 'assumed-uncertain', params: { date: day.date, kind: 'take-profit', shares: 6, price: '73.04' } }],
    ...over,
  };
}
