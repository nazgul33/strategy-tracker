import { describe, expect, test } from 'bun:test';
import { MarketDataError, fetchDailyBars, fetchDailyBarsAndSplits, fetchLastClose, fetchPreMarketPrice } from '@st/market-data';
import { fetchIntradayBars } from '@st/market-data/intraday';

const BODY = { chart: { error: null, result: [{ timestamp: [1795815000], indicators: { quote: [{ open: [1], high: [1], low: [1], close: [1] }] } }] } };

type Run = (fetchImpl: typeof fetch) => Promise<unknown>;

const dailyBarsAndSplits: Run = (f) => fetchDailyBarsAndSplits('TQQQ', '2026-11-23', '2026-11-30', f);

// Every fetcher goes through the same request() and readJson(): the failures are checked on one, the limit on each.
const calls: Run[] = [
  dailyBarsAndSplits,
  (f) => fetchDailyBars('TQQQ', '2026-11-23', '2026-11-30', f),
  (f) => fetchLastClose('TQQQ', f),
  (f) => fetchIntradayBars('TQQQ', '30m', '5d', f),
];

function timeoutError(): Error {
  return new DOMException('The operation timed out.', 'TimeoutError');
}

describe('the time limit of every request', () => {
  test('fetchDailyBarsAndSplits answers MarketDataError http when the limit runs out while the body is read, and for a 200 body that is not JSON', async () => {
    const headersOnly = { ok: true, status: 200, json: () => Promise.reject(timeoutError()) };
    for (const answer of [() => Promise.resolve(headersOnly), () => Promise.resolve(new Response('<html>Too Many Requests</html>'))]) {
      const error = await dailyBarsAndSplits(answer as any).then(
        () => null,
        (e) => e,
      );
      expect(error).toBeInstanceOf(MarketDataError);
      expect((error as MarketDataError).kind).toBe('http');
    }
  });

  test('every request gets a limit of exactly REQUEST_TIMEOUT_MS', async () => {
    const original = AbortSignal.timeout;
    const limits: number[] = [];
    AbortSignal.timeout = ((ms: number) => {
      limits.push(ms);
      return original.call(AbortSignal, ms);
    }) as typeof AbortSignal.timeout;
    try {
      const fetchImpl = (() => Promise.resolve(new Response(JSON.stringify(BODY)))) as any;
      for (const run of calls) await run(fetchImpl).catch(() => {});
      await fetchPreMarketPrice('TQQQ', '2026-11-27', fetchImpl);
      expect(limits).toEqual(Array(calls.length + 1).fill(15_000));
    } finally {
      AbortSignal.timeout = original;
    }
  });

  test('a signal that really fires aborts a request that never answers', async () => {
    const fetchImpl = ((url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
        init?.signal?.throwIfAborted();
      })) as any;
    const original = AbortSignal.timeout;
    AbortSignal.timeout = (() => AbortSignal.abort(timeoutError())) as typeof AbortSignal.timeout;
    try {
      const error: any = await fetchLastClose('TQQQ', fetchImpl).catch((e) => e);
      expect(error).toBeInstanceOf(MarketDataError);
      expect(error.kind).toBe('http');
      expect(await fetchPreMarketPrice('TQQQ', '2026-11-27', fetchImpl)).toBeNull();
    } finally {
      AbortSignal.timeout = original;
    }
  });
});
