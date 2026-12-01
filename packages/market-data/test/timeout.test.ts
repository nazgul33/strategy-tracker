import { describe, expect, test } from 'bun:test';
import { MarketDataError, REQUEST_TIMEOUT_MS, fetchDailyBars, fetchDailyBarsAndSplits, fetchLastClose, fetchPreMarketPrice } from '@st/market-data';
import { fetchIntradayBars } from '@st/market-data/intraday';

const BODY = { chart: { error: null, result: [{ timestamp: [1795815000], indicators: { quote: [{ open: [1], high: [1], low: [1], close: [1] }] } }] } };

const calls: Array<{ name: string; run: (fetchImpl: typeof fetch) => Promise<unknown> }> = [
  { name: 'fetchDailyBarsAndSplits', run: (f) => fetchDailyBarsAndSplits('TQQQ', '2026-11-23', '2026-11-30', f) },
  { name: 'fetchDailyBars', run: (f) => fetchDailyBars('TQQQ', '2026-11-23', '2026-11-30', f) },
  { name: 'fetchLastClose', run: (f) => fetchLastClose('TQQQ', f) },
  { name: 'fetchIntradayBars', run: (f) => fetchIntradayBars('TQQQ', '30m', '5d', f) },
];

function timeoutError(): Error {
  return new DOMException('The operation timed out.', 'TimeoutError');
}

describe('the time limit of every request', () => {
  test('the limit is 15 seconds', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(15_000);
  });

  for (const { name, run } of calls) {
    test(`${name} passes an abort signal as the second argument`, async () => {
      const seen: unknown[] = [];
      const fetchImpl = ((url: unknown, init?: RequestInit) => {
        seen.push(init);
        return Promise.resolve(new Response(JSON.stringify(BODY)));
      }) as any;
      await run(fetchImpl).catch(() => {});
      expect(seen.length).toBe(1);
      expect((seen[0] as RequestInit).signal).toBeInstanceOf(AbortSignal);
    });

    test(`${name} answers MarketDataError http when the request times out`, async () => {
      const fetchImpl = (() => Promise.reject(timeoutError())) as any;
      const error = await run(fetchImpl).then(
        () => null,
        (e) => e,
      );
      expect(error).toBeInstanceOf(MarketDataError);
      expect((error as MarketDataError).kind).toBe('http');
    });
  }

  for (const { name, run } of calls) {
    test(`${name} answers MarketDataError http when the limit runs out while the body is read`, async () => {
      const headersOnly = { ok: true, status: 200, json: () => Promise.reject(timeoutError()) };
      const error = await run((() => Promise.resolve(headersOnly)) as any).then(
        () => null,
        (e) => e,
      );
      expect(error).toBeInstanceOf(MarketDataError);
      expect((error as MarketDataError).kind).toBe('http');
    });

    test(`${name} answers MarketDataError http for a 200 body that is not JSON`, async () => {
      const error = await run((() => Promise.resolve(new Response('<html>Too Many Requests</html>'))) as any).then(
        () => null,
        (e) => e,
      );
      expect(error).toBeInstanceOf(MarketDataError);
      expect((error as MarketDataError).kind).toBe('http');
    });
  }

  test('fetchPreMarketPrice answers null when the limit runs out while the body is read', async () => {
    const headersOnly = { ok: true, status: 200, json: () => Promise.reject(timeoutError()) };
    expect(await fetchPreMarketPrice('TQQQ', '2026-11-27', (() => Promise.resolve(headersOnly)) as any)).toBeNull();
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
      for (const { run } of calls) await run(fetchImpl).catch(() => {});
      await fetchPreMarketPrice('TQQQ', '2026-11-27', fetchImpl);
      expect(limits).toEqual(Array(calls.length + 1).fill(15_000));
    } finally {
      AbortSignal.timeout = original;
    }
  });

  test('fetchPreMarketPrice passes an abort signal as the second argument', async () => {
    const seen: unknown[] = [];
    const fetchImpl = ((url: unknown, init?: RequestInit) => {
      seen.push(init);
      return Promise.resolve(new Response(JSON.stringify(BODY)));
    }) as any;
    await fetchPreMarketPrice('TQQQ', '2026-11-27', fetchImpl);
    expect(seen.length).toBe(1);
    expect((seen[0] as RequestInit).signal).toBeInstanceOf(AbortSignal);
  });

  test('fetchPreMarketPrice answers null when the request times out', async () => {
    const fetchImpl = (() => Promise.reject(timeoutError())) as any;
    expect(await fetchPreMarketPrice('TQQQ', '2026-11-27', fetchImpl)).toBeNull();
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
