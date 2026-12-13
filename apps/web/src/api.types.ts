// DTO types mirroring the Hono JSON API responses (apps/server/src/http).
// api.ts re-exports everything here (`export type *`) so every existing
// `import type { … } from '../api'` site keeps working unchanged. The run and fill
// DTOs, the simulator types and the request bodies live in api.run.types.ts,
// api.sim.types.ts and api.inputs.types.ts and are re-exported from here.

import type { DetectedDto } from './api.pending.types';

export type * from './api.run.types';
export type * from './api.sim.types';
export type * from './api.inputs.types';

export interface NotificationDto {
  id: number;
  runId: number | null;
  chatId: string;
  text: string;
  sentAt: string;
}

export type { DetectedDto, HeldBucketDto, PendingFillDto } from './api.pending.types';

/** The strategies the Vision review page lists (`GET /api/vision-reviews?strategy=`). */
export type VisionStrategy = 'mr' | 'ib' | 'vr';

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
  proposedShares: number | null; // null = keep the booked shares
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
  /** Time limit of one vision read, whole seconds (5 to 240). */
  visionTimeoutSec: number;
  hasVisionApiKey: boolean;
  /** The owner's extra tickers for price candles, upper-case. */
  barTickers: string[];
  /** Default per-side trading cost, integer ppm (from DEFAULT_COST_PERCENT). */
  defaultCostPpm: number;
}
