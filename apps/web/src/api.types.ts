// DTO types mirroring the Hono JSON API responses (apps/server/src/http).
// api.ts re-exports everything here (`export type *`) so every existing
// `import type { … } from '../api'` site keeps working unchanged. The run and fill
// DTOs, the simulator types and the request bodies live in api.run.types.ts,
// api.mr.sim.types.ts and api.mr.inputs.types.ts and are re-exported from here.

export type * from './api.run.types';
export type * from './api.mr.sim.types';
export type * from './api.mr.inputs.types';

export interface NotificationDto {
  id: number;
  runId: number | null;
  chatId: string;
  text: string;
  sentAt: string;
}

export type { HeldBucketDto, PendingEditInput } from './api.mr.pending.types';

/** The strategies the Vision review page lists (`GET /api/vision-reviews?strategy=`). */
export type VisionStrategy = 'mr' | 'ib' | 'vr';

/**
 * A frozen snapshot of the fields vision read; `price` is myriadths as string, `fee` cents.
 * The order fields are what the broker screen said about the order (a stop-market reads `'0'`).
 */
export interface DetectedDto {
  side: string | null;
  shares: number | null;
  price: string | null;
  filledOn: string | null;
  fee: number | null;
  orderType?: string | null;
  orderPrice?: string | null;
  orderedShares?: number | null;
}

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
  /** The call that read it. */
  model: string;
  promptVersion: string;
  /** Bands were applied to the stored image. */
  masked: boolean;
  /** Marked as a test sample (`captures.sample_marked_at` is set). */
  sampleMarked: boolean;
}

/** What became of a read: a waiting row, or why it did not (`GET /api/vision-reviews/:id/sample-reads`). */
export type VisionReadDisposition = 'row' | 'duplicate' | 'copy' | 'conflict' | 'set-aside' | 'other-ticker' | 'invalid';

/** One read of the call behind a kept screenshot, with its latest decision, for the test-sample popup. Prices are myriadths as decimal strings. */
export interface VisionSampleReadDto {
  id: number;
  disposition: VisionReadDisposition;
  /** The latest decision; null when none was made. */
  outcome: 'confirmed' | 'rejected' | null;
  /** Ticked when the screenshot was marked before. */
  sampleExpected: boolean;
  side: 'buy' | 'sell';
  ticker: string;
  shares: number;
  price: string;
  filledOn: string | null;
  fee: number | null;
  orderType: string | null;
  orderPrice: string | null;
  orderedShares: number | null;
  orderTime: string | null;
  /** The booked values of a confirmed read. */
  final: { side: 'buy' | 'sell'; shares: number; price: string; filledOn: string; fee: number } | null;
}

export interface VisionSampleReadsDto {
  /** The screenshot is marked as a test sample. */
  marked: boolean;
  reads: VisionSampleReadDto[];
}

/** A rectangle in image pixels: x, y (top left), width, height. */
export type MaskRectDto = [x: number, y: number, w: number, h: number];

export type VisionFailedOutcome = 'empty' | 'unparseable' | 'incompatible' | 'http' | 'timeout';
export type VisionEditedField = 'side' | 'shares' | 'price' | 'date' | 'fee' | 'orderPrice';

/** The accuracy figures of a set of reads (all of a strategy's, or those of one model and prompt version). */
export interface VisionFiguresDto {
  calls: number;
  failed: Record<VisionFailedOutcome, number>;
  notConfigured: number;
  fills: number;
  invalid: number;
  rows: number;
  bookedAsRead: number;
  bookedEdited: number;
  editedBy: Record<VisionEditedField, number>;
  rejected: number;
  conflicts: { applied: number; dismissed: number };
  setAside: number;
  duplicates: number;
  /** Every non-legacy read of the calls: the base of the two counts below. */
  reads: number;
  dateNotRead: number;
  feeNotRead: number;
  /** Rows and conflict reads with no decision yet. */
  open: number;
}

export type VisionPeriod = '7' | '30' | '90' | 'all';

/** `GET /api/vision-reviews/summary`: `byVersion` is empty unless more than one model and prompt version appear. */
export interface VisionSummaryDto extends VisionFiguresDto {
  mask: { calls: number; failed: number };
  byVersion: Array<{ model: string; promptVersion: string } & VisionFiguresDto>;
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

export type SettingSource = 'settings' | 'env' | 'none';

/** What the server uses now and where it comes from; the fields of `SettingsDto` are the stored overrides. */
export interface SettingsInEffectDto {
  visionBaseUrl: { value: string | null; source: SettingSource };
  visionModel: { value: string | null; source: SettingSource };
  visionApiKey: { source: SettingSource };
  digestLang: { value: 'en' | 'ko'; source: 'settings' | 'env' };
}

/** The answer of `POST /api/settings/vision-test`: a failure of the vision API is a 200 with `ok: false`. */
export type VisionTestDto =
  | { ok: true; ms: number; model: string | null }
  | { ok: false; reason: 'http' | 'incompatible' | 'timeout'; detail: string }
  | { ok: false; reason: 'not-configured' };

/** The answer of `POST /api/settings/vision-models`: the server's model names, else why there are none. */
export type VisionModelsDto =
  | { ok: true; models: string[] }
  | { ok: false; reason: 'http' | 'incompatible' | 'timeout' | 'no-list'; detail: string }
  | { ok: false; reason: 'not-configured' };

/** The values typed on the Settings page and not saved; a missing one is the value in effect. */
export interface VisionTestInput {
  visionBaseUrl?: string;
  visionModel?: string;
  visionApiKey?: string;
}

export interface SettingsDto {
  /** The stored override, '' when none. */
  visionBaseUrl: string;
  visionModel: string;
  /** '' | 'en' | 'ko' */
  digestLang: string;
  inEffect: SettingsInEffectDto;
  /** Time limit of one vision read, whole seconds (`MIN_VISION_TIMEOUT_SEC` to `MAX_VISION_TIMEOUT_SEC` of `@st/core`). */
  visionTimeoutSec: number;
  hasVisionApiKey: boolean;
  /** The owner's extra tickers for price candles, upper-case. */
  barTickers: string[];
  /** Default per-side trading cost, integer ppm (from DEFAULT_COST_PERCENT). */
  defaultCostPpm: number;
}
