// Wire shapes of the IB routes (apps/server/src/domain/ib/{view,day-log,log-check,entry-views}.ts).
// Cents are integers, prices are myriadth strings, T is the engine's 3-decimal text.
import type { IbAssumedDayDto, IbDayPartDto, IbEarlyDto } from './api.ib.assumed.types';
import type { RunStatus } from './api.types';

export type * from './api.ib.assumed.types';

export type IbSplits = 20 | 30 | 40;
export type IbTakeProfitType = 'normal' | 'loc';
export type IbDayKind = 'first-buy' | 'first-half' | 'second-half' | 'reverse' | 'held' | 'cycle-ended';
export type IbMode = 'normal' | 'reverse';
export type IbOrderKind = 'main' | 'average' | 'ladder' | 'quarter' | 'take-profit' | 'reverse-sell' | 'reverse-buy';
export type IbOrderType = 'loc' | 'moc' | 'limit';
export type IbRemark = 'above-range' | 'below-range' | 'forced-minimum' | 'big-number';
export type IbWarning = 'forced-minimum' | 'no-cash' | 'ref-fallback' | 'missing-close' | 'short-closes';
export type IbRefSource = 'premarket' | 'last-close' | 'provisional-close';
export type IbExplainCode =
  | 'mode' | 'reverse-entered' | 'reverse-exit-test' | 'returned' | 't' | 'half' | 'cash' | 'buy-amount' | 'star' | 'star-reverse' | 'ref'
  | 'row-main' | 'row-average' | 'ladder' | 'big-number' | 'quarter' | 'take-profit' | 'reverse-sell' | 'warning'
  | 'assumed-day' | 'assumed-fill' | 'assumed-uncertain';
export type IbLogKind = 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused';
export type IbBlocked = 'paused' | 'split-expected' | 'no-close' | 'no-funds' | 'unsettled';
export type IbSide = 'buy' | 'sell';

export interface IbSettingsDto {
  splits: IbSplits;
  poolCents: number;
  volatilityPpm: number;
  takeProfitPpm: number;
  takeProfitType: IbTakeProfitType;
  acceptancePpm: number;
  firstBigPpm: number;
  midBigPpm: number;
  ladderCoverPpm: number;
  ladderMaxRows: number;
  compounding: boolean;
}

export interface IbRunDto {
  id: number;
  name: string;
  ticker: string;
  status: RunStatus;
  costPpm: number;
  createdAt: string;
  holdReason: 'split-suspected' | null;
  /** The first day whose unbooked fills are assumed; null: nothing is assumed. */
  assumeFrom: string | null;
  settings: IbSettingsDto;
}

export type IbRunSummaryDto = IbRunDto & {
  cycleSeq: number;
  kind: IbDayKind;
  reverseDay: number;
  t: string;
  shares: number;
  cashCents: number;
  surplusCents: number;
  valueCents: number | null;
  /** The number of open assumed days. */
  pendingCount: number;
  /** The number of screenshot fills waiting to be confirmed. */
  waitingCount: number;
};

/** A split recorded after a cycle ended; the cycle's prices and share counts are as they were before it. */
export interface IbLaterSplitDto {
  effectiveOn: string;
  ratioNum: number;
  ratioDen: number;
}

export interface IbCycleDto {
  id: number;
  seq: number;
  startDate: string;
  endDate: string | null;
  poolCents: number;
  surplusCents: number;
  splits: IbSplits;
  volatilityPpm: number;
  costPpm: number;
  feesCents: number;
  realizedCents: number;
  ended: boolean;
  /** Empty for the open cycle. */
  laterSplits: IbLaterSplitDto[];
}

export interface IbBooksDto {
  shares: number;
  avg: string | null;
  cashCents: number;
  surplusCents: number;
  evalCents: number | null;
  valueCents: number | null;
  runFeesCents: number;
}

export interface IbOrderDto {
  side: IbSide;
  type: IbOrderType;
  kind: IbOrderKind;
  /** null for a market-on-close order. */
  price: string | null;
  shares: number;
  remarks: IbRemark[];
}

export interface IbExplainStep {
  code: IbExplainCode;
  params: Record<string, string | number>;
}

/** A recorded split the owner has not answered: the run's figures as the split is assumed, and as they were before it. */
export interface IbAssumedSplitDto {
  effectiveOn: string;
  ratioNum: number;
  ratioDen: number;
  /** `owner` for a split entered by hand. */
  source: 'provider' | 'owner';
  sharesBefore: number;
  avgBefore: string | null;
  shares: number;
  avg: string | null;
}

/** The split calendar's entry that blocks the run (`blocked: 'split-expected'`): its day and ratio as the calendar lists them (null parts: the ratio could not be read). */
export interface IbExpectedSplitDto {
  entryId: number;
  effectiveOn: string;
  numerator: number | null;
  denominator: number | null;
  ratioText: string;
}

export interface IbPlanDto {
  date: string;
  provisional: boolean;
  blocked: IbBlocked | null;
  kind: IbDayKind;
  mode: IbMode;
  reverseDay: number;
  reverseEnteredOn: string | null;
  reverseReason: 't' | 'cash' | null;
  returned: boolean;
  t: string;
  shares: number;
  avg: string | null;
  cashCents: number;
  unitCents: number;
  buyAmountCents: number;
  starPrice: string | null;
  starPpm: number | null;
  ref: { price: string; source: IbRefSource } | null;
  lastClose: string | null;
  prevCloses: string[];
  orders: IbOrderDto[];
  warnings: IbWarning[];
  explain: IbExplainStep[];
  assumedSplits: IbAssumedSplitDto[];
  /** The open assumed days and, when it is assumed, the trading day before the order day; oldest first. */
  assumedDays: IbAssumedDayDto[];
  /** The newest finished day whose close is not stored yet; it is not one of the days. */
  notCountedYet: string | null;
  /** The days whose take-profit alone is assumed from the candles before their close is counted (and the ones that are not, with `why`). */
  early: IbEarlyDto[];
  /** The calendar entry no answer covers yet; set while the plan is `split-expected` (and also for a paused run, which is `paused`). */
  expectedSplit: IbExpectedSplitDto | null;
}

export interface IbSplitHoldDto {
  prevDate: string | null;
  prevClose: string | null;
  lastDate: string | null;
  lastClose: string | null;
  suggested: { ratioNum: number; ratioDen: number } | null;
}

export interface IbRunDetailDto {
  run: IbRunDto;
  today: string;
  /** The default trade date of a new fill: the last trading day whose close has passed. */
  fillDate: string;
  lastClose: { date: string; close: string } | null;
  cycle: IbCycleDto;
  books: IbBooksDto;
  plan: IbPlanDto;
  splitHold: IbSplitHoldDto | null;
  pendingCount: number;
  /** The number of screenshot fills waiting to be confirmed. */
  waitingCount: number;
  /** The orders of the order day against the ones sent that day: none sent, the same, or others. */
  sent: 'none' | 'same' | 'differs';
  warnDays: { date: string; assumedFills: number | null }[];
}

/**
 * The plan as it was logged: without its orders and explanation, plus the cycle it belongs to.
 * `assumedSplits` is missing in a row logged before splits were assumed, `assumedDays` and `notCountedYet` in one logged before fills were,
 * `expectedSplit` in one logged before the split calendar, `early` in one logged before the candles were read.
 */
export type IbLogStateDto = Omit<IbPlanDto, 'orders' | 'explain' | 'assumedSplits' | 'assumedDays' | 'notCountedYet' | 'early' | 'expectedSplit'> & {
  cycleSeq: number;
  assumedSplits?: IbAssumedSplitDto[];
  assumedDays?: IbAssumedDayDto[];
  notCountedYet?: string | null;
  early?: IbEarlyDto[];
  expectedSplit?: IbExpectedSplitDto | null;
};

export interface IbLogDto {
  id: number;
  tradeDate: string;
  kind: IbLogKind;
  createdAt: string;
  engineVersion: number;
  state: IbLogStateDto;
  orders: IbOrderDto[];
  explain: IbExplainStep[];
  /** False for a row of an earlier cycle or of a closed run: the server refuses to check it (409 `ib-log-not-checkable`). */
  checkable: boolean;
  /** The later splits of the row's cycle. */
  laterSplits: IbLaterSplitDto[];
}

export interface IbLogFieldDiffDto {
  field: string;
  logged: string;
  now: string;
}

export interface IbLogCheckDto {
  same: boolean;
  fields: IbLogFieldDiffDto[];
  ordersChanged: boolean;
  now: IbPlanDto;
}

export interface IbFillDto {
  id: number;
  side: IbSide;
  shares: number;
  price: string;
  fee: number;
  filledOn: string;
  /** `assumed` for a fill booked from the assumption ("Filled as assumed"). */
  source: 'manual' | 'capture' | 'assumed';
  /** The price of the order the fill is for, when it is known. */
  orderPrice: string | null;
  orderKind: string | null;
  /** Where in its day the fill is. */
  dayPart: IbDayPartDto;
  createdAt: string;
  cycleSeq: number;
}

export interface IbCorrectionDto {
  id: number;
  kind: 'split' | 'manual' | 'none' | 'cash';
  effectiveOn: string;
  ratioNum: number | null;
  ratioDen: number | null;
  shares: number | null;
  avgPrice: string | null;
  amountCents: number | null;
  note: string | null;
  createdAt: string;
  cycleSeq: number;
  /** True for the current answer to a recorded split, which can be taken back. */
  answersSplit: boolean;
  /** That answer is a split whose ratio is not the recorded one; `recordedRatio` is then the recorded one, null otherwise. */
  ratioMismatch: boolean;
  recordedRatio: { ratioNum: number; ratioDen: number } | null;
}

export type IbCreateInput = { name: string; ticker: string; poolCents: number } & Partial<IbSettingsDto> & { costPpm?: number };

/** Prices and fees are USD strings ("71.80"); a blank or missing fee is left to the server (the cycle's cost rate). */
export interface IbFillInput {
  side: IbSide;
  shares: number;
  price: string;
  fee?: string;
  filledOn: string;
  orderKind?: string;
  /**
   * The fill happened after the close: only a take-profit fill of a run whose take-profit is `normal` has the box. The server places the fill
   * from it whenever it is present (true or false) and keeps a stored fill's place when it is left out, so an edit sends it only when the owner changed the box.
   */
  afterClose?: boolean;
}

/**
 * The four bodies of POST /corrections. A `split` answers the split recorded for its date, whose ratio it takes.
 * A "none" answer to a split hold may leave its date out.
 */
export type IbCorrectionInput =
  | { kind: 'split'; effectiveOn: string; note?: string }
  | { kind: 'manual'; effectiveOn: string; shares: number; avgPrice: string; note?: string }
  | { kind: 'cash'; effectiveOn: string; amountCents: number; note?: string }
  | { kind: 'none'; effectiveOn?: string; note?: string };
