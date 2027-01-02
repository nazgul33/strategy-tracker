// Shared IB fixtures (wire-shaped: cents are numbers, prices are myriadth strings). Pure data, no runtime imports.
// The story is the first-half case of the engine tests: SOXL, 20 splits, a pool of $10,000 (unit $500), 8 shares at an
// average of 60.86, T 1.000, a pre-market price of 60.00 on 2026-12-08 and a star price of 71.81.
import type {
  IbAssumedSplitDto,
  IbCycleDto,
  IbDayCancelDto,
  IbExplainStep,
  IbLogDto,
  IbOrderDto,
  IbPlanDto,
  IbRunDetailDto,
  IbRunDto,
  IbRunSummaryDto,
  IbSettingsDto,
} from '../api.ib.types';
import type { OpenSplitDto } from '../api.splitpause.types';
import type { Route } from './fetchStub';
import { CANCEL_LIST } from './splitPause';

export const IB_SETTINGS = {
  splits: 20,
  poolCents: 1_000_000,
  volatilityPpm: 200_000,
  takeProfitPpm: 200_000,
  takeProfitType: 'normal',
  acceptancePpm: 300_000,
  firstBigPpm: 100_000,
  midBigPpm: 150_000,
  ladderCoverPpm: 300_000,
  ladderMaxRows: 30,
  compounding: false,
} satisfies IbSettingsDto;

export const IB_RUN: IbRunDto = {
  id: 5,
  name: 'SOXL infinite',
  ticker: 'SOXL',
  status: 'active',
  costPpm: 700,
  createdAt: '2026-12-07 14:00:00',
  pauseCause: null,
  assumeFrom: '2026-12-07',
  closedOn: null,
  settings: IB_SETTINGS,
};

export const IB_ORDERS: IbOrderDto[] = [
  { side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3, remarks: [] },
  { side: 'buy', type: 'loc', kind: 'average', price: '608600', shares: 5, remarks: [] },
  { side: 'buy', type: 'loc', kind: 'ladder', price: '555500', shares: 1, remarks: [] },
  { side: 'buy', type: 'loc', kind: 'ladder', price: '500000', shares: 1, remarks: [] },
  { side: 'buy', type: 'loc', kind: 'ladder', price: '454500', shares: 1, remarks: [] },
  { side: 'sell', type: 'loc', kind: 'quarter', price: '718100', shares: 2, remarks: [] },
  { side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, remarks: [] },
];

export const IB_EXPLAIN: IbExplainStep[] = [
  { code: 'mode', params: { kind: 'first-half' } },
  { code: 't', params: { shares: 8, avg: '60.86', unit: '500.00', t: '1.000' } },
  { code: 'half', params: { t: '1.000', half: 10, which: 'first' } },
  { code: 'cash', params: { cash: '5131.20', unit: '500.00', surplus: '0.00' } },
  { code: 'buy-amount', params: { source: 'unit', amount: '500.00', feePpm: 0, net: '500.00' } },
  { code: 'star', params: { cPpm: 200_000, t: '1.000', n: 20, starPpm: 180_000, avg: '60.86', star: '71.81' } },
  { code: 'ref', params: { price: '60.00', source: 'premarket', low: '42.00', high: '78.00' } },
  { code: 'row-main', params: { basis: 'star', price: '71.80', shares: 3 } },
  { code: 'row-average', params: { price: '60.86', shares: 5 } },
  { code: 'ladder', params: { rows: 3, top: '55.55', bottom: '45.45', floor: '42.00' } },
  { code: 'quarter', params: { held: 8, shares: 2, price: '71.81' } },
  { code: 'take-profit', params: { avg: '60.86', pPpm: 200_000, price: '73.04', shares: 6, type: 'limit' } },
];

export const IB_PLAN: IbPlanDto = {
  date: '2026-12-08',
  provisional: false,
  blocked: null,
  kind: 'first-half',
  mode: 'normal',
  reverseDay: 0,
  reverseEnteredOn: null,
  reverseReason: null,
  t: '1.000',
  shares: 8,
  avg: '608600',
  cashCents: 513_120,
  unitCents: 50_000,
  buyAmountCents: 50_000,
  starPrice: '718100',
  starPpm: 180_000,
  ref: { price: '600000', source: 'premarket' },
  lastClose: '600000',
  prevCloses: ['600000'],
  orders: IB_ORDERS,
  warnings: [],
  explain: IB_EXPLAIN,
  assumedSplits: [],
  assumedDays: [],
  notCountedYet: null,
  waitingClose: null,
  early: [],
  expectedSplit: null,
  splitBlock: null,
  splitMismatches: [],
};

export const IB_SUMMARY: IbRunSummaryDto = {
  ...IB_RUN,
  cycleSeq: 1,
  kind: 'first-half',
  reverseDay: 0,
  t: '1.000',
  shares: 8,
  cashCents: 513_120,
  surplusCents: 0,
  valueCents: 561_120,
  splitHold: null,
  pendingCount: 0,
  waitingCount: 0,
  blocked: null,
};

/** A TQQQ run on reverse day 2 with no close stored yet, so its value is not known. */
export const IB_SUMMARY_REVERSE: IbRunSummaryDto = {
  ...IB_RUN,
  id: 6,
  name: 'TQQQ infinite',
  ticker: 'TQQQ',
  settings: { ...IB_SETTINGS, splits: 40, poolCents: 2_274_000, volatilityPpm: 150_000, takeProfitPpm: 150_000 },
  cycleSeq: 2,
  kind: 'reverse',
  reverseDay: 2,
  t: '32.810',
  shares: 190,
  cashCents: 217_788,
  surplusCents: 0,
  valueCents: null,
  splitHold: null,
  pendingCount: 0,
  waitingCount: 0,
  blocked: null,
};

export const IB_CYCLE: IbCycleDto = {
  id: 1,
  seq: 1,
  startDate: '2026-12-07',
  endDate: null,
  poolCents: 1_000_000,
  surplusCents: 0,
  splits: 20,
  volatilityPpm: 200_000,
  costPpm: 700,
  feesCents: 0,
  realizedCents: 0,
  ended: false,
  laterSplits: [],
};

export const IB_DETAIL: IbRunDetailDto = {
  run: IB_RUN,
  today: '2026-12-08',
  nowTime: '06:00',
  fillDate: '2026-12-07',
  lastClose: { date: '2026-12-07', close: '600000' },
  cycle: IB_CYCLE,
  books: { shares: 8, avg: '608600', cashCents: 513_120, surplusCents: 0, evalCents: 48_000, valueCents: 561_120, runFeesCents: 0 },
  plan: IB_PLAN,
  splitHold: null,
  pendingCount: 0,
  waitingCount: 0,
  sent: 'same',
  fixed: null,
  warnDays: [],
  cashAdjustable: true,
  settledByFills: [],
  lastSettle: null,
  undelivered: false,
  marketClosed: false,
  dayCancel: null,
};

/** The run detail with another id and name (the same books and plan). */
export function ibDetail(over: Partial<IbRunDetailDto> & { id?: number; name?: string } = {}): IbRunDetailDto {
  const { id = IB_RUN.id, name = IB_RUN.name, ...rest } = over;
  return { ...IB_DETAIL, ...rest, run: { ...IB_RUN, id, name } };
}

export function ibPlan(over: Partial<IbPlanDto> = {}): IbPlanDto {
  return { ...IB_PLAN, ...over };
}

/** The run detail with run fields changed (status, hold reason) and, optionally, other detail fields. */
export function ibRunDetail(run: Partial<IbRunDto>, over: Partial<IbRunDetailDto> = {}): IbRunDetailDto {
  return { ...IB_DETAIL, ...over, run: { ...IB_RUN, ...run } };
}

/** A split suspected: the close halved from 60.00 to 30.00 between two mornings, so a 2-for-1 split is suggested. */
export const IB_SPLIT_HOLD: OpenSplitDto = {
  effectiveOn: '2026-12-07',
  found: 'jump',
  numerator: null,
  denominator: null,
  seen: { before: '600000', beforeOn: '2026-12-04', after: '300000', afterOn: '2026-12-07', afterAt: null, ratioNum: 2, ratioDen: 1 },
  question: true,
};

/** A 2-for-1 split the price provider reports for 2026-12-08, not answered yet: 10 shares at 100.00 are read as 20 at 50.00. */
export const IB_ASSUMED_SPLIT: IbAssumedSplitDto = {
  effectiveOn: '2026-12-08',
  ratioNum: 2,
  ratioDen: 1,
  source: 'provider',
  sharesBefore: 10,
  avgBefore: '1000000',
  shares: 20,
  avg: '500000',
};

/** Today's voided list: the orders of the pause message's fixture, no new list yet. */
export const ibDayCancel = (over: Partial<IbDayCancelDto> = {}): IbDayCancelDto => ({
  ...CANCEL_LIST, replacesAt: null, same: false, fillToday: false, ...over,
});

/** The paused run waiting for an answer: no orders, nothing explained. */
export const IB_HELD_DETAIL: IbRunDetailDto = ibRunDetail(
  { status: 'paused', pauseCause: 'split' },
  {
    splitHold: IB_SPLIT_HOLD,
    plan: ibPlan({ blocked: 'paused', kind: 'held', orders: [], explain: [], starPrice: null, starPpm: null, ref: null, warnings: [] }),
  },
);

const { orders: _orders, explain: _explain, ...PLAN_STATE } = IB_PLAN;

/** A morning row: the state is the plan without its orders and explanation, plus the cycle number. */
export const IB_LOG: IbLogDto = {
  id: 21,
  tradeDate: '2026-12-08',
  kind: 'morning',
  createdAt: '2026-12-08 08:30:00',
  engineVersion: 1,
  state: { ...PLAN_STATE, cycleSeq: 1 },
  orders: IB_ORDERS,
  explain: IB_EXPLAIN,
  checkable: true,
  laterSplits: [],
};

export function ibLog(over: Partial<IbLogDto> = {}): IbLogDto {
  return { ...IB_LOG, ...over };
}

// The Vision review list first (its address holds no other route's), then sub-resources, run details
// next, the bare list last: the stub matches by substring.
export const IB_APP_ROUTES: Route[] = [
  { url: '/api/vision-reviews?strategy=ib', json: { entries: [] } },
  { url: '/cycles', json: [] },
  { url: '/fills', json: [] },
  { url: '/corrections', json: [] },
  { url: '/notifications', json: [] },
  { url: '/api/ib/runs/1', json: ibDetail({ id: 1, name: 'First IB run' }) },
  { url: '/api/ib/runs/2', json: ibDetail({ id: 2, name: 'Second IB run' }) },
  { url: '/api/ib/runs', json: [IB_SUMMARY] },
];
