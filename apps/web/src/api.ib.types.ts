// Wire shapes of the IB routes (apps/server/src/domain/ib/{view,day-log,log-check}.ts; the fills, corrections and input bodies are in api.ib.entries.types.ts).
// Cents are integers, prices are myriadth strings, T is the engine's 3-decimal text.
import type { IbAssumedDayDto, IbEarlyDto } from './api.ib.assumed.types';
import type { IbFixedDayDto } from './api.ib.fixed.types';
export type { IbFixedDayDto, IbFixedPartDto } from './api.ib.fixed.types';
import type { IbLastSettleDto } from './api.ib.settle.types';
import type { IbSplitBlockDto, IbSplitMismatchDto } from './api.ib.split.types';
import type { CancelListDto, OpenSplitDto, RowBlockDto, RunPauseCauseDto } from './api.splitpause.types';
import type { RunStatus } from './api.types';

export type * from './api.ib.assumed.types';
export type * from './api.ib.entries.types';
export type * from './api.ib.log.types';
export type * from './api.ib.settle.types';
export type * from './api.ib.split.types';

export type IbSplits = 20 | 30 | 40;
export type IbTakeProfitType = 'normal' | 'loc';
export type IbDayKind = 'first-buy' | 'first-half' | 'second-half' | 'reverse' | 'held' | 'cycle-ended';
export type IbMode = 'normal' | 'reverse';
export type IbOrderKind = 'main' | 'average' | 'ladder' | 'quarter' | 'take-profit' | 'reverse-sell' | 'reverse-buy';
export type IbOrderType = 'loc' | 'moc' | 'limit';
export type IbRemark = 'above-range' | 'below-range' | 'forced-minimum' | 'big-number';
export type IbWarning = 'forced-minimum' | 'no-cash' | 'ref-fallback' | 'missing-close' | 'short-closes' | 'gap-closes';
export type IbRefSource = 'premarket' | 'last-close' | 'provisional-close' | 'premarket-1h' | 'regular';
export type IbExplainCode =
  | 'mode' | 'reverse-entered' | 'reverse-exit-test' | 'reverse-stay-test' | 'returned' | 't' | 't-running' | 'half' | 'cash' | 'buy-amount' | 'star' | 'star-reverse' | 'ref'
  | 'row-main' | 'row-average' | 'ladder' | 'big-number' | 'quarter' | 'take-profit' | 'reverse-sell' | 'warning'
  | 'assumed-day' | 'assumed-fill' | 'assumed-uncertain';
export type IbLogKind = 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused' | 'changed' | 'cancelled';
export type IbBlocked = 'paused' | 'cancelled' | 'split-pending' | 'split-expected' | 'split-merge' | 'split-books' | 'split-jump' | 'price-old-terms' | 'no-close' | 'no-funds' | 'unsettled' | 'no-price';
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
  /** The day the change would apply from. */
  date: string;
  /** Today's close orders are fixed: the change applies from `date`, with no day to choose. */
  closeFixed: boolean;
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
  pauseCause: RunPauseCauseDto;
  /** The first day whose unbooked fills are assumed; null: nothing is assumed. */
  assumeFrom: string | null;
  /** The day a closed run's record ends; null for a run that is not closed (or a closed one with no known day). */
  closedOn?: string | null;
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
  /** The run's open split, or null. */
  splitHold: OpenSplitDto | null;
  blocked: RowBlockDto | null;
};

/** A split recorded after a cycle ended; the cycle's prices and share counts are as they were before it. */
export interface IbLaterSplitDto {
  effectiveOn: string;
  ratioNum: number;
  ratioDen: number;
  /** The split came after the run was closed, so the run does not count it. */
  afterClose?: boolean;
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
  /** The finished day whose close is not stored yet, with its orders: the day "Edit and book" can settle before the close is counted. Absent in a logged state. */
  closePendingDay?: IbAssumedDayDto | null;
  /** A take-profit fill is booked dated the plan's day. Absent in a plan logged before it. */
  takeProfitBooked?: boolean;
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

/** The reverse settings that apply on the order day and the change dated after it, if any; `isDefault` is N − 1, `onPrice` the price trigger. */
export interface IbReverseDto {
  aboveTenths: number;
  isDefault: boolean;
  onPrice: boolean;
  pending: { from: string; aboveTenths: number; isDefault: boolean; onPrice: boolean } | null;
}

/** What of today's voided lists may still be at the broker; no order when a new list changes nothing (`same`). */
export interface IbDayCancelDto extends CancelListDto {
  /** The New York time (`HH:MM`) of the list that a new one replaced; null while no new list stands. */
  replacesAt: string | null;
  same: boolean;
  /** A fill of today is booked or waits in Pending. */
  fillToday: boolean;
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
  splitHold: OpenSplitDto | null;
  pendingCount: number;
  /** The number of screenshot fills waiting to be confirmed. */
  waitingCount: number;
  /** The orders of the order day against the ones sent that day: none sent, the same, or others. */
  sent: 'none' | 'same' | 'differs';
  /** null: no part is fixed for the plan's day and it has no cancel mark. */
  fixed: IbFixedDayDto | null;
  warnDays: { date: string; assumedFills: number | null }[];
  /** The latest cycle has no buy yet, so a cash adjustment is accepted. */
  cashAdjustable: boolean;
  /** The days that would be assumed days but for their booked fills, with those fills' ids. */
  settledByFills: { date: string; fillIds: number[] }[];
  /** The newest settle record of the latest cycle; null for none. */
  lastSettle: IbLastSettleDto | null;
  /** The order day's newest orders message did not reach Telegram (its row is logged with no delivery). */
  undelivered: boolean;
  /** The outside calendar holds the run's orders of today as for a closed market, and today's close has not passed. */
  marketClosed: boolean;
  /** Null: no list of today is voided, or today is not the order day. */
  dayCancel: IbDayCancelDto | null;
  /** Today's list came late: the price of today had not fitted the split the run counts (`before`) until it did (`after`). Absent: no such list. */
  lateList?: { before: string; after: string };
  /** The time of the last pass that asks again for a price that blocks (`price-old-terms`); absent when no later pass does. */
  askAgainUntil?: string;
  /** Absent from an older server: no line. */
  reverse?: IbReverseDto;
}
