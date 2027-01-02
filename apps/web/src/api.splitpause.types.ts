// Wire shapes of the split pause (apps/server/src/domain/{split-open,today-answer,split-jump}.ts). Prices are myriadth strings (jsonBig).

export type SplitFoundDto = 'missing' | 'jump' | 'due' | 'pending' | 'recorded' | 'removed';

/** The move of the stored prices that fits a split of `ratioNum` for `ratioDen`. */
export interface JumpSeenDto {
  before: string;
  beforeOn: string;
  after: string;
  afterOn: string;
  /** epoch seconds of today's price; null for a close */
  afterAt: number | null;
  ratioNum: number;
  ratioDen: number;
}

/** A run's open split. A ratio that is not known is null in both parts. */
export interface OpenSplitDto {
  effectiveOn: string;
  found: SplitFoundDto;
  numerator: number | null;
  denominator: number | null;
  seen: JumpSeenDto | null;
  /** false: nothing to answer, Resume is the action */
  question: boolean;
}

/** A run a bulk Resume could not resume. */
export interface FailedRunDto {
  id: number;
  name: string;
}

/** Why a paused run is paused; null: the owner paused it himself. */
export type RunPauseCauseDto = 'split' | null;

/** An order the owner may have at the broker; `then` is its figures after the split. */
export interface OutOrderDto {
  side: 'buy' | 'sell';
  type: 'loc' | 'limit' | 'market' | 'stop';
  shares: number;
  price: string | null;
  then: { shares: number; price: string | null } | null;
}

/** Why today's price blocks the orders of an active IB run. */
export type RowBlockDto = 'split-jump' | 'price-old-terms';

/** What of a run may still be at the broker after a split paused it; `unreadable`: the stored orders cannot be read back, so there are none. */
export interface CancelListDto {
  orders: OutOrderDto[];
  unreadable: boolean;
}

export type NoOrdersWhyDto =
  | 'after-close' | 'not-trading' | 'before-morning' | 'no-price' | 'no-more-passes' | 'no-close' | 'prices-pending' | 'deleted-fills'
  | 'already-out' | 'own-pause' | 'step-due' | 'split-open' | 'blocked' | 'ladder-stands' | 'inactive' | 'failed';

/** What became of today's orders after an answer or a Resume. */
export type TodayAnswerDto =
  | { kind: 'sent'; same: boolean }
  | { kind: 'none'; why: NoOrdersWhyDto }
  | {
      kind: 'fill';
      fills: { side: 'buy' | 'sell'; shares: number; price: string; waiting: boolean }[];
      voided: OutOrderDto[];
      numerator: number | null;
      denominator: number | null;
    };

/** A run a bulk Resume resumed that got no orders, with what became of them. */
export interface NoOrdersRunDto {
  id: number;
  name: string;
  ticker: string;
  today: TodayAnswerDto;
}

/** A run a bulk Resume left paused because its split is not answered. */
export interface RefusedRunDto {
  id: number;
  name: string;
  split: OpenSplitDto;
}
