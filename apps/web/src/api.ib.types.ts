// Wire shapes of the IB routes (apps/server/src/domain/ib/{view,day-log,log-check}.ts; the fills, corrections and input bodies are in api.ib.entries.types.ts).
// Cents are integers, prices are myriadth strings, T is the engine's 3-decimal text.
import type { IbAssumedDayDto, IbEarlyDto } from './api.ib.assumed.types';
import type { IbLastSettleDto } from './api.ib.settle.types';
import type { IbSplitBlockDto, IbSplitMismatchDto } from './api.ib.split.types';
import type { RunStatus } from './api.types';

export type * from './api.ib.assumed.types';
export type * from './api.ib.entries.types';
export type * from './api.ib.settle.types';
export type * from './api.ib.split.types';

export type IbSplits = 20 | 30 | 40;
export type IbTakeProfitType = 'normal' | 'loc';
export type IbDayKind = 'first-buy' | 'first-half' | 'second-half' | 'reverse' | 'held' | 'cycle-ended';
export type IbMode = 'normal' | 'reverse';
export type IbOrderKind = 'main' | 'average' | 'ladder' | 'quarter' | 'take-profit' | 'reverse-sell' | 'reverse-buy';
export type IbOrderType = 'loc' | 'moc' | 'limit';
export type IbRemark = 'above-range' | 'below-range' | 'forced-minimum' | 'big-number';
export type IbWarning = 'forced-minimum' | 'no-cash' | 'ref-fallback' | 'missing-close' | 'short-closes';
export type IbRefSource = 'premarket' | 'last-close' | 'provisional-close' | 'premarket-1h';
export type IbExplainCode =
  | 'mode' | 'reverse-entered' | 'reverse-exit-test' | 'reverse-stay-test' | 'returned' | 't' | 't-running' | 'half' | 'cash' | 'buy-amount' | 'star' | 'star-reverse' | 'ref'
  | 'row-main' | 'row-average' | 'ladder' | 'big-number' | 'quarter' | 'take-profit' | 'reverse-sell' | 'warning'
  | 'assumed-day' | 'assumed-fill' | 'assumed-uncertain';
export type IbLogKind = 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused';
export type IbBlocked = 'paused' | 'split-pending' | 'split-expected' | 'split-merge' | 'split-books' | 'split-jump' | 'no-close' | 'no-funds' | 'unsettled';
export type IbReferenceOutcome = 'stored' | 'final' | 'blocked' | 'not-today' | 'too-early' | 'no-price' | 'split-held';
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
  /** Reverse mode starts above this T, in tenths; null or absent: splits − 1. */
  reverseAboveTenths?: number | null;
  /** Reverse mode is also entered on a close below average × (1 − accepted volatility range); absent: off. */
  reverseOnPrice?: boolean;
}

/** What saving the settings would do to the order day's mode (`POST /settings/check`); `flip` is null when nothing changes or nothing is asked. */
export interface IbSettingsCheckDto {
  flip: 'enters' | 'leaves' | null;
  /** True when dating the threshold change the next trading day avoids the flip; "Start from the next trading day" is offered only then (absent reads as false). */
  deferrable: boolean;
  date: string;
  t: string;
  reverseDay: number;
  aboveTenths: number;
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
  /** A logged state of engine 4 may say `cash`. */
  reverseReason: 't' | 'cash' | 'price' | null;
  /** The threshold the plan was computed with, in tenths; absent in a plan logged before the setting. */
  reverseAboveTenths?: number;
  /** The price trigger the plan was computed with; absent in a plan logged before it. */
  reverseOnPrice?: boolean;
  t: string;
  shares: number;
  avg: string | null;
  cashCents: number;
  /** A logged state has `budgetCents` (engine 5) or `unitCents` (engine 4), not both. */
  unitCents?: number;
  budgetCents?: number;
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
  /** On an `unsettled` plan: the day whose close is not stored yet, when the plan waits for that close only; null otherwise. */
  waitingClose: string | null;
  /** The days whose take-profit alone is assumed from the candles before their close is counted (and the ones that are not, with `why`). */
  early: IbEarlyDto[];
  /** The calendar entry no answer covers yet; set while the plan is `split-expected` (and also for a paused run, which is `paused`). */
  expectedSplit: IbExpectedSplitDto | null;
  /** The split that blocks the plan first; null for none. */
  splitBlock: IbSplitBlockDto | null;
  /** The answers whose ratio is not the recorded one; kept on a blocked plan too. */
  splitMismatches: IbSplitMismatchDto[];
}

export interface IbSplitHoldDto {
  prevDate: string | null;
  prevClose: string | null;
  lastDate: string | null;
  lastClose: string | null;
  suggested: { ratioNum: number; ratioDen: number } | null;
  /** What raised the hold; null for a hold stored before the evidence was kept. */
  trigger: 'closes' | 'missing' | 'premarket' | null;
  /** The day a split would take effect for the hold; null for none. */
  splitOn: string | null;
}

/** The reverse settings that apply on the order day and the change dated after it, if any; `isDefault` is N − 1, `onPrice` the price trigger. */
export interface IbReverseDto {
  aboveTenths: number;
  isDefault: boolean;
  onPrice: boolean;
  pending: { from: string; aboveTenths: number; isDefault: boolean; onPrice: boolean } | null;
}

export interface IbRunDetailDto {
  run: IbRunDto;
  today: string;
  /** The New York time of the read, HH:MM. */
  nowTime: string;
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
  /** The latest cycle has no buy yet, so a cash adjustment is accepted. */
  cashAdjustable: boolean;
  /** The days that would be assumed days but for their booked fills, with those fills' ids. */
  settledByFills: { date: string; fillIds: number[] }[];
  /** The newest settle record of the latest cycle; null for none. */
  lastSettle: IbLastSettleDto | null;
  /** Absent from an older server: no line. */
  reverse?: IbReverseDto;
}

/**
 * The plan as it was logged: without its orders and explanation, plus the cycle it belongs to.
 * `assumedSplits` is missing in a row logged before splits were assumed, `assumedDays` and `notCountedYet` in one logged before fills were, `waitingClose` in one logged before a wait for a close was told,
 * `expectedSplit` in one logged before the split calendar, `early` in one logged before the candles were read, `splitBlock` and `splitMismatches` in one
 * logged before split holds were worded.
 */
export type IbLogStateDto = Omit<
  IbPlanDto,
  'orders' | 'explain' | 'assumedSplits' | 'assumedDays' | 'notCountedYet' | 'waitingClose' | 'early' | 'expectedSplit' | 'splitBlock' | 'splitMismatches'
> & {
  cycleSeq: number;
  assumedSplits?: IbAssumedSplitDto[];
  assumedDays?: IbAssumedDayDto[];
  notCountedYet?: string | null;
  waitingClose?: string | null;
  early?: IbEarlyDto[];
  expectedSplit?: IbExpectedSplitDto | null;
  splitBlock?: IbSplitBlockDto | null;
  splitMismatches?: IbSplitMismatchDto[];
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
