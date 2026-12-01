// Typed client for GET /api/price-bars/status (apps/server/src/http/routes/price-bars.ts). Same wire rules as api.ts.
import { getToken } from './api';
import { ApiError, call, type Http } from './api.call';

export type PriceBarState = 'ok' | 'backfilling' | 'behind' | 'terms-changed' | 'no-candles' | 'not-collected';

export interface PriceBarTickerDto {
  ticker: string;
  source: 'run' | 'owner';
  count30m: number;
  count1h: number;
  /** ISO instants of the oldest and the newest stored 30-minute candle; null when none is stored */
  oldest30m: string | null;
  newest30m: string | null;
  state: PriceBarState;
}

export interface PriceBarsStatusDto {
  tickers: PriceBarTickerDto[];
}

export interface PriceBarsApi {
  status(): Promise<PriceBarsStatusDto>;
}

/** A 200 that is not the status (an empty or HTML body from a proxy) is a failed request, so the page shows its error note. */
function isStatus(body: unknown): body is PriceBarsStatusDto {
  if (typeof body !== 'object' || body === null) return false;
  const tickers = (body as { tickers?: unknown }).tickers;
  return Array.isArray(tickers) && tickers.every((x) => typeof x === 'object' && x !== null);
}

export function createPriceBarsApi(http: Http, opts: { getToken: () => string | null } = { getToken }): PriceBarsApi {
  return {
    status: async () => {
      const headers: Record<string, string> = {};
      const token = opts.getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      const body = await call<unknown>(http, '/api/price-bars/status', { headers });
      if (!isStatus(body)) throw new ApiError(200, 'http-200');
      return body;
    },
  };
}

export const priceBarsApi = createPriceBarsApi((url, init) => fetch(url, init));
