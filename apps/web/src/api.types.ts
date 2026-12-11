// DTO types mirroring the Hono JSON API responses (apps/server/src/http).
// api.ts re-exports everything here (`export type *`) so every existing
// `import type { … } from '../api'` site keeps working unchanged.

import type { SplitHoldBadgeDto } from './api.runsplits.types';
import type { DetectedDto } from './api.pending.types';

// ------------------------------------------------------------------- DTOs
export type RunStatus = 'active' | 'paused' | 'closed';

export interface RunDto {
  id: number;
  strategyKey: string;
  ticker: string;
  name: string;
  poolCents: number;
  costPpm: number;
  buyGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  sellGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  cutLossPpm: number; // integer ppm, multiple of 1_000, 0–500_000; 0 = off
  status: RunStatus;
  stateJson: string;
  createdAt: string;
  /** a run list row only: the split the run is held for, or null */
  splitHold?: SplitHoldBadgeDto | null;
}

export interface ProgressViewDto {
  heldCount: number;
  cashCents: number;
  exposureCents: number;
  realizedCents: number;
  winRate: number | null;
}

export interface BucketDto {
  index: number;
  state: 'empty' | 'held' | 'force_sell';
  shares: number;
  buyPrice: string | null; // myriadths as string
  buyFeeCents: number;
  filledOn: string | null;
}

export interface ClosedBucketDto {
  index: number;
  shares: number;
  buyPrice: string;
  soldPrice: string;
  buyFeeCents: number;
  sellFeeCents: number;
  openedOn: string;
  closedOn: string;
}

export interface RunStateDto {
  buckets: BucketDto[];
  cashCents: number;
  closed: ClosedBucketDto[];
  ages: Record<string, number>;
}

export interface RunDetailDto extends RunDto {
  progressView: ProgressViewDto;
  state: RunStateDto;
  /** The server's New York date (YYYY-MM-DD). */
  today?: string;
}

export interface OrderDto {
  id: number;
  runId: number;
  tradeDate: string;
  kind: 'buy_loc' | 'sell_loc' | 'market_sell' | 'stop_sell';
  bucketIdx: number;
  limitPrice: string; // myriadths as string
  shares: number;
  status: 'open' | 'filled' | 'stale' | 'cancelled';
  skipReason: string | null;
  cancelReason: string | null;
}

export interface FillDto {
  id: number;
  runId: number;
  bucketIdx: number;
  side: 'buy' | 'sell';
  ticker: string;
  shares: number;
  price: string; // myriadths as string
  fee: number; // cents
  filledOn: string;
  source: 'capture' | 'manual' | 'seed';
  createdAt: string;
}

export interface NotificationDto {
  id: number;
  runId: number | null;
  chatId: string;
  text: string;
  sentAt: string;
}

export type { DetectedDto, HeldBucketDto, PendingFillDto } from './api.pending.types';

/** One resolved fill of a kept screenshot. `final` is null for a reject. */
export interface VisionReviewFillDto {
  id: number;
  outcome: 'confirmed' | 'rejected';
  edited: boolean;
  /** The operator supplied the fee; when false, a final fee that differs from the detected one was derived, not typed. */
  feeOverridden: boolean;
  detected: DetectedDto;
  final: DetectedDto | null;
}

/** A kept screenshot with every fill resolved from it, newest first on the wire. */
export interface VisionReviewEntryDto {
  captureId: number;
  runId: number;
  ticker: string;
  createdAt: string;
  mime: string;
  byteLen: number;
  fills: VisionReviewFillDto[];
}

/** An open fill correction proposed from a later screenshot. */
export interface CorrectionDto {
  id: number;
  runId: number;
  fillId: number;
  captureId: number | null;
  side: string;
  ticker: string;
  bookedShares: number;
  bookedFilledOn: string;
  bookedPrice: string; // myriadths as string
  bookedFee: number; // cents
  proposedPrice: string; // myriadths as string
  proposedFee: number | null; // cents
  status: string;
  stale: boolean;
  createdAt: string;
}

export interface PriceHistoryBar {
  readonly tradeDate: string;
  /** settled daily close, myriadths as decimal string (jsonBig) */
  readonly close: string;
}

export interface PriceHistoryDto {
  readonly start: string | null;
  readonly bars: PriceHistoryBar[];
}

export interface SettingsDto {
  visionBaseUrl: string;
  visionModel: string;
  digestLang: string;
  /** Time limit of one vision read, whole seconds (5 to 240). */
  visionTimeoutSec: number;
  hasVisionApiKey: boolean;
  /** The owner's extra tickers for price candles, upper-case. */
  barTickers: string[];
  /** Default per-side trading cost, integer ppm (from DEFAULT_COST_PERCENT). */
  defaultCostPpm: number;
}

export interface SimRunDto {
  id: number;
  ticker: string;
  fromDate: string;
  toDate: string;
  poolCents: number;
  costPpm: number;
  buyGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  sellGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  cutLossPpm: number; // integer ppm, multiple of 1_000, 0–500_000; 0 = off
  paramsJson: string;
  /** A draft is editable and re-runnable; saving it makes it read-only history. */
  draft: boolean;
  createdAt: string;
}

export type SimEvent =
  // `kind` is the order kind that filled. Optional on read: sim_days rows stored before the
  // field existed have none, and the replay falls back to grouping by side and day.
  | { type: 'fill'; side: 'buy' | 'sell'; kind?: 'buy_loc' | 'sell_loc' | 'market_sell' | 'stop_sell'; bucketIndex: number; shares: number; price: string; feeCents: number }
  | { type: 'skipped'; bucketIndex: number; reason: string };

export interface SimOrderDto {
  kind: string;
  bucketIndex: number;
  limitPrice: string;
  shares: number;
  ageDays?: number; // stamped on sells by computeOrders; old stored plans lack it
}

export interface SimPlanDto {
  orders: SimOrderDto[];
  skips: SimOrderDto[];
  notices: { code: string; params?: Record<string, string | number> }[];
}

export interface SimDayDto {
  id: number;
  simRunId: number;
  tradeDate: string;
  planJson: SimPlanDto;
  stateJson: RunStateDto;
  eventsJson: SimEvent[];
}

export interface SimDetailDto {
  run: SimRunDto;
  days: SimDayDto[];
}

// ------------------------------------------------------------------ inputs
export interface CreateRunInput {
  name: string;
  ticker: string;
  costPpm: number; // integer ppm ≥ 0
  buyGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  sellGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  cutLossPpm?: number; // integer ppm, multiple of 1_000, 0–500_000; omitted → server default 0 (off)
  poolCents: number; // integer cents > 0
  bucketCount?: number; // omitted → server default (10)
  seed?: { cashCents?: number; buckets?: { shares: number; buyPrice: string; filledOn: string }[] };
}

/**
 * `overrides` of POST /pending/:id/confirm. Only changed fields are present: an
 * unchanged field is omitted (the server rejects `side: null`). `feeCents: null`
 * is meaningful: recompute the fee from the run's cost ppm.
 */
export interface PendingOverrides {
  side?: 'buy' | 'sell';
  shares?: number;
  price?: string; // "12.34"
  filledOn?: string; // YYYY-MM-DD
  feeCents?: number | null;
  bucketIdx?: number; // sell only; omitted = automatic
}

/** Body of POST /runs/:id/fills — USD strings; the ticker is the run's own, server-stamped. */
export interface ManualFillInput {
  side: 'buy' | 'sell';
  shares: number;
  price: string; // "12.34"
  fee?: string; // "0.50" or omitted
  filledOn: string; // YYYY-MM-DD
  bucketIdx?: number; // the 0-based bucket a buy is added to or starts, or a sell closes; omitted = automatic
}

/** Body of POST /runs/:id/fills/move: the ticked fills of one bucket and the 0-based bucket they go to. */
export interface MoveFillsInput {
  fillIds: number[];
  toBucket: number;
}

/** Answer of POST /runs/:id/fills/move; `deltaCents` is the cash adjustment the move booked (0 for none). */
export interface MoveFillsResult {
  ok: true;
  moved: number;
  deltaCents: number;
}

export interface SimInput {
  ticker: string;
  from: string;
  to: string;
  poolCents: number;
  costPpm: number;
  buyGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  sellGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  cutLossPpm?: number; // integer ppm, multiple of 1_000, 0–500_000; omitted → server default 0 (off)
  params?: { bucketCount?: number; maxAgeDays?: number };
}

/** PUT body for Apply: the draft's ticker is its identity, so it is never sent. */
export type SimUpdateInput = Omit<SimInput, 'ticker'>;
