// Fixtures of the split hold of an MR or VR run (wire-shaped). Pure data, no runtime imports.
import type { RunSplitAnswerDto, RunSplitViewDto } from '../api.runsplits.types';
import type { Route } from './fetchStub';

export const SPLIT_DAY = '2026-12-08';

/** A SOXL run of 45 shares held for the calendar's 1-for-10 (close $5.00 in the old terms): 4 shares and $25.00 in lieu. */
export const SPLIT_HELD: RunSplitViewDto = {
  hold: { effectiveOn: SPLIT_DAY, found: 'due', numerator: 1, denominator: 10, seen: null, question: true, recorded: false, source: 'calendar' },
  fillsAfter: [],
  prefill: { sharesBefore: 45, close: { price: '50000', terms: 'old' }, sharesAfter: 4, cashInLieuCents: 2500 },
  answers: [],
  cancel: null,
};

/** A run of 50 shares held for a calendar entry whose ratio could not be read (close $10.00 in the old terms): no ratio, no figures. */
export const SPLIT_UNREAD: RunSplitViewDto = {
  hold: { effectiveOn: SPLIT_DAY, found: 'due', numerator: null, denominator: null, seen: null, question: true, recorded: false, source: 'calendar' },
  fillsAfter: [],
  prefill: { sharesBefore: 50, close: { price: '100000', terms: 'old' }, sharesAfter: null, cashInLieuCents: null },
  answers: [],
  cancel: null,
};

export const SPLIT_NOTHING: RunSplitViewDto = { hold: null, fillsAfter: [], prefill: null, answers: [], cancel: null };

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
