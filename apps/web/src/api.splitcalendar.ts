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
  /** `restartedOn`: the day the ticker's candles were started again, when that was just before the split (the candles fetched then may be adjusted twice) */
  | { kind: 'lagging'; effectiveOn: string; numerator: number; denominator: number; restartedOn?: string };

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

/** The split calendar's refused read: the owner's open question (`answer` null) or the answer that was given. */
export interface RefusalDto {
  /** 12 lower-case hex characters; an answer carries it, so that an answer to an older question is stale */
  token: string;
  /** the ISO instant the refusal began */
  since: string;
  /** how many upcoming entries the last answers listed */
  listed: number;
  /** how many of them the newest answer lacks */
  missing: number;
  /** up to five of the missing entries, the tracked tickers first */
  examples: { ticker: string; effectiveOn: string }[];
  answer: null | 'keep' | 'accept';
  /** the ISO instant of the answer; null while it is unanswered */
  answeredAt: string | null;
}

export interface SplitBoardDto {
  decisions: SplitDecisionDto[];
  /** ascending day, then the order the server stored them in (row id) */
  entries: SplitEntryRowDto[];
  /** the ISO instant of the last read of the calendar; null when it was never read */
  readAt: string | null;
  /** the calendar was last read more than two days ago */
  stale: boolean;
  /** the refusal the calendar's reads are under; null (or absent) when they are read as usual */
  refusal?: RefusalDto | null;
}

export type RefusalAnswer = 'accepted' | 'accepted-later' | 'kept' | 'stale';

export interface SplitCalendarApi {
  board(): Promise<SplitBoardDto>;
  /** A 409 `not-open` says the item was decided meanwhile (or does not apply); a 404 that the entry is gone from the table. */
  decide(id: number, action: SplitDecisionAction): Promise<void>;
  /** The owner's answer to the refusal's question (POST /api/split-calendar/refusal); a 409 `stale` (an older question, or none) answers `stale`, any other failure rejects. */
  answerRefusal(action: 'accept' | 'keep', token: string): Promise<RefusalAnswer>;
}

/** A 200 that is not the board (an empty or HTML body from a proxy) is a failed request, so the page shows its error note. */
function isBoard(body: unknown): body is SplitBoardDto {
  if (typeof body !== 'object' || body === null) return false;
  const b = body as { decisions?: unknown; entries?: unknown; stale?: unknown; readAt?: unknown; refusal?: unknown };
  const objects = (x: unknown) => Array.isArray(x) && x.every((v) => typeof v === 'object' && v !== null);
  const refusal = b.refusal === undefined || b.refusal === null || (typeof b.refusal === 'object' && !Array.isArray(b.refusal));
  return objects(b.decisions) && objects(b.entries) && typeof b.stale === 'boolean' && (b.readAt === null || typeof b.readAt === 'string') && refusal;
}

const ANSWERS: readonly string[] = ['accepted', 'accepted-later', 'kept', 'stale'];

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
    answerRefusal: async (action, token) => {
      try {
        const body = await call<{ result?: unknown }>(http, '/api/split-calendar/refusal', {
          method: 'POST',
          headers: headers({ 'content-type': 'application/json' }),
          body: JSON.stringify({ action, token }),
        });
        if (typeof body?.result !== 'string' || !ANSWERS.includes(body.result)) throw new ApiError(200, 'http-200');
        return body.result as RefusalAnswer;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) return 'stale';
        throw err;
      }
    },
  };
}

export const splitCalendarApi = createSplitCalendarApi((url, init) => fetch(url, init));
