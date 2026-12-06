// Typed client for GET /api/split-calendar and POST /api/split-calendar/:id/decision
// (apps/server/src/http/routes/split-calendar.ts). Same wire rules as api.ts: instants are ISO strings.
import { getToken } from './api';
import { ApiError, call, type Http } from './api.call';

export type SplitEntryState = 'upcoming' | 'recorded' | 'owner' | 'run' | 'waiting' | 'decision' | 'dismissed' | 'gone';
export type SplitDecisionAction = 'dismiss' | 'restore' | 'watch' | 'ack';

/** One entry of the calendar. The ratio is two numbers, both null when its text could not be read; `ratioText` is the text as given. */
export interface SplitEntryDto {
  id: number;
  ticker: string;
  effectiveOn: string;
  numerator: number | null;
  denominator: number | null;
  ratioText: string;
  missed: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  dismissedAt: string | null;
  askAfter: string | null;
  acknowledgedAt: string | null;
  announcedAt: string | null;
  goneToldAt: string | null;
  askedAt: string | null;
}

export type SplitEntryRowDto = SplitEntryDto & { state: SplitEntryState };

/** What a held ticker's candles wait for. */
export type HoldExplanationDto =
  | { kind: 'calendar'; entryId: number; effectiveOn: string; numerator: number; denominator: number }
  | { kind: 'lagging'; effectiveOn: string; numerator: number; denominator: number };

export type SplitDecisionDto =
  | {
      kind: 'prices-changed';
      ticker: string;
      /** the ISO instant the ticker was first held */
      since: string;
      compared: number | null;
      differed: number | null;
      /** the fetched close over the stored one, in millionths */
      factorPpm: number | null;
      context: HoldExplanationDto | null;
      askedAt: string | null;
    }
  | {
      kind: 'not-seen';
      entry: SplitEntryDto;
      /** the day the ticker's candles were started again, when that was on or after the fifth trading day before the entry's day */
      restartedOn: string | null;
    }
  | { kind: 'ratios-differ'; entry: SplitEntryDto; recorded: { effectiveOn: string; numerator: number; denominator: number } };

export interface SplitBoardDto {
  decisions: SplitDecisionDto[];
  /** ascending day, then ticker */
  entries: SplitEntryRowDto[];
  /** the ISO instant of the last read of the calendar; null when it was never read */
  readAt: string | null;
  /** the calendar was last read more than two days ago */
  stale: boolean;
}

export interface SplitCalendarApi {
  board(): Promise<SplitBoardDto>;
  /** A 409 `not-open` says the item was decided meanwhile (or does not apply); a 404 that the entry is gone from the table. */
  decide(id: number, action: SplitDecisionAction): Promise<void>;
}

/** A 200 that is not the board (an empty or HTML body from a proxy) is a failed request, so the page shows its error note. */
function isBoard(body: unknown): body is SplitBoardDto {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as { decisions?: unknown; entries?: unknown; stale?: unknown; readAt?: unknown };
  const objects = (x: unknown) => Array.isArray(x) && x.every((v) => typeof v === 'object' && v !== null);
  return objects(b.decisions) && objects(b.entries) && typeof b.stale === 'boolean' && (b.readAt === null || typeof b.readAt === 'string');
}

export function createSplitCalendarApi(http: Http, opts: { getToken: () => string | null } = { getToken }): SplitCalendarApi {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const out: Record<string, string> = { ...extra };
    const token = opts.getToken();
    if (token) out.Authorization = `Bearer ${token}`;
    return out;
  };
  return {
    board: async () => {
      const body = await call<unknown>(http, '/api/split-calendar', { headers: headers() });
      if (!isBoard(body)) throw new ApiError(200, 'http-200');
      return body;
    },
    decide: async (id, action) => {
      await call<unknown>(http, `/api/split-calendar/${id}/decision`, {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({ action }),
      });
    },
  };
}

export const splitCalendarApi = createSplitCalendarApi((url, init) => fetch(url, init));
