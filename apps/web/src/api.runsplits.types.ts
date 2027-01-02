// Wire shapes of the split hold routes of the MR and VR runs (apps/server/src/http/routes/run-splits.ts). Cents are integers.
import type { CancelListDto, OpenSplitDto, TodayAnswerDto } from './api.splitpause.types';

export type RunSplitAnswerKind = 'confirmed' | 'edited' | 'none' | 'auto';

/** The run's open split; `recorded`: the price provider has reported it. */
export interface SplitHoldDto extends OpenSplitDto {
  recorded: boolean;
  source: 'provider' | 'owner' | 'calendar' | 'pending' | 'prices';
}

/** The fills of one day dated on or after the open split: they have to be deleted before a split can be answered. */
export interface FillDayDto {
  date: string;
  count: number;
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

/** Oldest answer first. No hold, no pre-fill; a pre-fill means there is a question to answer. */
export interface RunSplitViewDto {
  hold: SplitHoldDto | null;
  fillsAfter: FillDayDto[];
  prefill: SplitPrefillDto | null;
  answers: RunSplitAnswerDto[];
  /** The orders to cancel at the broker, of a paused run a split stopped; null: there is none to name. */
  cancel: CancelListDto | null;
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

export interface SplitAnswerResultDto {
  answer: RunSplitAnswerDto;
  today: TodayAnswerDto;
  /** A VR run whose current cycle was opened on the old count: its V, band and Pool stay until the next cycle. */
  cycleKept?: true;
}
