// Shared split-calendar fixtures (wire-shaped: instants are ISO strings). Pure data, no runtime imports.
import type { SplitBoardDto, SplitDecisionDto, SplitEntryDto, SplitEntryRowDto, SplitEntryState } from '../api.splitcalendar';

export function splitEntry(over: Partial<SplitEntryDto> = {}): SplitEntryDto {
  return {
    id: 7, ticker: 'QID', effectiveOn: '2026-12-01', numerator: 2, denominator: 1, ratioText: '2 : 1', missed: 0,
    firstSeenAt: '2026-11-20T13:00:00.000Z', lastSeenAt: '2026-12-01T13:00:00.000Z', dismissedAt: null, askAfter: null,
    acknowledgedAt: null, announcedAt: null, goneToldAt: null, askedAt: null, ...over,
  };
}

export function splitEntryRow(state: SplitEntryState, over: Partial<SplitEntryDto> = {}): SplitEntryRowDto {
  return { ...splitEntry(over), state };
}

/** 2026-12-02T01:00Z is 1 December 20:00 in New York and already 2 December in UTC and Seoul: the date shown is New York's. */
export const HELD_SINCE = '2026-12-02T01:00:00.000Z';

export function pricesChanged(over: Partial<Extract<SplitDecisionDto, { kind: 'prices-changed' }>> = {}): SplitDecisionDto {
  return { kind: 'prices-changed', ticker: 'QID', since: HELD_SINCE, compared: 120, differed: 118, factorPpm: 500_000, context: null, askedAt: null, ...over };
}

export const notSeen = (over: Partial<SplitEntryDto> = {}, restartedOn: string | null = null): SplitDecisionDto => ({
  kind: 'not-seen', entry: splitEntry({ id: 8, ...over }), restartedOn,
});

export const ratiosDiffer = (over: Partial<SplitEntryDto> = {}): SplitDecisionDto => ({
  kind: 'ratios-differ',
  entry: splitEntry({ id: 9, ticker: 'ABC', numerator: 3, denominator: 2, ratioText: '3:2', ...over }),
  recorded: { effectiveOn: '2026-12-02', numerator: 2, denominator: 1 },
});

export function splitBoard(over: Partial<SplitBoardDto> = {}): SplitBoardDto {
  return { decisions: [], entries: [], readAt: '2026-12-01T13:00:00.000Z', stale: false, ...over };
}
