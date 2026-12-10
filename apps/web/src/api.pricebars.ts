// Typed client for GET /api/price-bars/status (apps/server/src/http/routes/price-bars.ts). Same wire rules as api.ts.
import { getToken } from './api';
import { ApiError, call, type Http } from './api.call';

export type PriceBarState = 'ok' | 'backfilling' | 'behind' | 'terms-changed' | 'no-candles' | 'failing' | 'not-collected';

export interface PriceBarTickerDto {
  ticker: string;
  source: 'run' | 'owner' | 'sim';
  count30m: number;
  count1h: number;
  /** ISO instants of the oldest and the newest stored 30-minute candle; null when none is stored */
  oldest30m: string | null;
  newest30m: string | null;
  state: PriceBarState;
  /** why a ticker that is behind or has no candle is so; null for any other state and while no run has served the ticker */
  why: PriceBarWhy | null;
  /** what a held ticker waits for: a split the calendar lists, or a recorded split the provider's candles have not followed; null when nothing explains the hold (or the ticker is not held) */
  explanation: PriceBarExplanation | null;
  /** a held ticker's hold: the instant it began and what it compared (null figures for a hold made before they were kept) */
  hold: PriceBarHoldDto | null;
  /** the day (YYYY-MM-DD) an idle ticker's candles are removed; null until the owner was told */
  removeOn: string | null;
}

export type PriceBarExplanation = 'calendar' | 'lagging';

export type PriceBarWhy = 'unknown-symbol' | 'request-failed' | 'nothing-new' | 'catching-up';

export interface PriceBarHoldDto {
  since: string;
  compared: number | null;
  differed: number | null;
  /** the fetched close over the stored one, in millionths */
  factorPpm: number | null;
}

export interface PriceBarsStatusDto {
  tickers: PriceBarTickerDto[];
}

/** Whether a ticker's candles of each size are stored (GET /api/price-bars/:ticker/ready) and whether they are held. */
export interface BarReadyDto {
  bars30m: 'done' | 'needed';
  bars1h: 'done' | 'needed';
  held: boolean;
}

export interface PriceBarsApi {
  status(): Promise<PriceBarsStatusDto>;
  /** Deletes a held ticker's candles and fetches it again as a new one (POST /api/price-bars/:ticker/restart); 409 `not-held` or `explained` deletes nothing. */
  restart(ticker: string): Promise<void>;
  ready(ticker: string): Promise<BarReadyDto>;
  /** Fetches one size of a ticker's candles for a simulation (POST /api/price-bars/:ticker/collect) and answers how many it stores. */
  collect(ticker: string, size: '30m' | '1h'): Promise<{ ok: true; count: number }>;
}

/** A 200 that is not the status (an empty or HTML body from a proxy) is a failed request, so the page shows its error note. */
function isStatus(body: unknown): body is PriceBarsStatusDto {
  if (typeof body !== 'object' || body === null) return false;
  const tickers = (body as { tickers?: unknown }).tickers;
  return Array.isArray(tickers) && tickers.every((x) => typeof x === 'object' && x !== null);
}

export function createPriceBarsApi(http: Http, opts: { getToken: () => string | null } = { getToken }): PriceBarsApi {
  const authHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {};
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  };
  return {
    status: async () => {
      const body = await call<unknown>(http, '/api/price-bars/status', { headers: authHeaders() });
      if (!isStatus(body)) throw new ApiError(200, 'http-200');
      return body;
    },
    restart: async (ticker) => {
      await call<unknown>(http, `/api/price-bars/${encodeURIComponent(ticker)}/restart`, { method: 'POST', headers: authHeaders() });
    },
    ready: (ticker) => call<BarReadyDto>(http, `/api/price-bars/${encodeURIComponent(ticker)}/ready`, { headers: authHeaders() }),
    collect: (ticker, size) =>
      call<{ ok: true; count: number }>(http, `/api/price-bars/${encodeURIComponent(ticker)}/collect`, {
        method: 'POST',
        headers: { ...authHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ size }),
      }),
  };
}

export const priceBarsApi = createPriceBarsApi((url, init) => fetch(url, init));
