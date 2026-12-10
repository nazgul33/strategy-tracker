// Wire shapes of the split hold routes of the MR and VR runs (apps/server/src/http/routes/run-splits.ts). Cents are integers.

export type RunSplitAnswerKind = 'confirmed' | 'edited' | 'none' | 'auto';

/** The split a run waits for an answer to; `recorded`: the price provider has reported it. */
export interface SplitHoldDto {
  effectiveOn: string;
  numerator: number;
  denominator: number;
  recorded: boolean;
  source: 'provider' | 'owner' | 'calendar';
}

/** The figures an answer of "confirm" stores, from the shares the run holds before the split. */
export interface SplitPrefillDto {
  sharesBefore: number;
  sharesAfter: number;
  cashInLieuCents: number;
}

export interface RunSplitAnswerDto {
  id: number;
  runId: number;
  ticker: string;
  effectiveOn: string;
  numerator: number;
  denominator: number;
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

/** Every kind sends `sharesBefore` from the pre-fill; `edited` also sends both figures. */
export interface SplitAnswerBody {
  effectiveOn: string;
  kind: 'confirmed' | 'edited' | 'none';
  sharesBefore: number;
  sharesAfter?: number;
  cashInLieuCents?: number;
}

/** The `splitHold` of a run list row: the split the run is held for, or null. */
export interface SplitHoldBadgeDto {
  effectiveOn: string;
  numerator: number;
  denominator: number;
}
