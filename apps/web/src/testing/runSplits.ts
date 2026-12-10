// Fixtures of the split hold of an MR or VR run (wire-shaped). Pure data, no runtime imports.
import type { RunSplitAnswerDto, RunSplitViewDto } from '../api.runsplits.types';
import type { Route } from './fetchStub';

export const SPLIT_DAY = '2026-12-08';

/** A SOXL run of 45 shares held for the calendar's 1-for-10: 4 shares and $25.00 in lieu. */
export const SPLIT_HELD: RunSplitViewDto = {
  hold: { effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, recorded: false, source: 'calendar' },
  prefill: { sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 2500 },
  answers: [],
};

export const SPLIT_NOTHING: RunSplitViewDto = { hold: null, prefill: null, answers: [] };

export const splitAnswer = (over: Partial<RunSplitAnswerDto> = {}): RunSplitAnswerDto => ({
  id: 3,
  runId: 1,
  ticker: 'SOXL',
  effectiveOn: SPLIT_DAY,
  numerator: 1,
  denominator: 10,
  kind: 'confirmed',
  sharesAfter: 4,
  cashInLieuCents: 2500,
  sharesBefore: 45,
  createdAt: '2026-12-09T10:00:00.000Z',
  createdAtMs: Date.now() - 86_400_000,
  ...over,
});

/** The route of a run with no split hold; the run page routes list it before the bare run route, which would answer it. */
export const splitRoute = (runId: number, json: RunSplitViewDto = SPLIT_NOTHING): Route => ({ url: `/api/runs/${runId}/split`, json });
