// Wire shapes of the split hold routes of the MR and VR runs (apps/server/src/http/routes/run-splits.ts). Cents are integers.

export type RunSplitAnswerKind = 'confirmed' | 'edited' | 'none' | 'auto';

/** The split a run waits for an answer to; `recorded`: the price provider has reported it. A ratio that could not be read is null in both parts. */
export interface SplitHoldDto {
  effectiveOn: string;
  numerator: number | null;
  denominator: number | null;
  recorded: boolean;
  source: 'provider' | 'owner' | 'calendar';
}

/**
 * The shares the run holds before the split, the stored close (`price` in myriadths as a string, in its own `terms`: 'old' or 'new'; null when
 * none is stored) and the figures an answer of "confirm" stores. `sharesAfter` and `cashInLieuCents` are null together, when the hold has no ratio.
 */
export interface SplitPrefillDto {
  sharesBefore: number;
  close: { price: string; terms: 'old' | 'new' } | null;
  sharesAfter: number | null;
  cashInLieuCents: number | null;
}

export interface RunSplitAnswerDto {
  id: number;
  runId: number;
  ticker: string;
  effectiveOn: string;
  /** null for a `none` or `auto` answer of a hold with no ratio */
  numerator: number | null;
  denominator: number | null;
  kind: RunSplitAnswerKind;
  sharesAfter: number | null;
  cashInLieuCents: number;
  sharesBefore: number;
  createdAt: string;
  /** epoch milliseconds */
  createdAtMs: number;
}

/** Oldest answer first. No hold, no pre-fill. */
export interface RunSplitViewDto {
  hold: SplitHoldDto | null;
  prefill: SplitPrefillDto | null;
  answers: RunSplitAnswerDto[];
}

/** Every kind sends `sharesBefore` from the pre-fill; `edited` also sends both figures and the ratio (`numerator` after, `denominator` before). */
export interface SplitAnswerBody {
  effectiveOn: string;
  kind: 'confirmed' | 'edited' | 'none';
  sharesBefore: number;
  numerator?: number;
  denominator?: number;
  sharesAfter?: number;
  cashInLieuCents?: number;
}

/** The `splitHold` of a run list row: the split the run is held for, or null. */
export interface SplitHoldBadgeDto {
  effectiveOn: string;
  numerator: number | null;
  denominator: number | null;
}
