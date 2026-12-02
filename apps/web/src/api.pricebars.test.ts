import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from './api';
import type { Http } from './api';
import { createPriceBarsApi } from './api.pricebars';

const ROW = { ticker: 'TQQQ', source: 'run', count30m: 3, count1h: 1, oldest30m: '2026-11-09T14:30:00.000Z', newest30m: null, state: 'ok' };

function recorder(status = 200, body: unknown = { tickers: [ROW] }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  };
  return { calls, api: createPriceBarsApi(http, { getToken: () => 't' }) };
}

describe('priceBarsApi', () => {
  test('status sends GET /api/price-bars/status with the session header and no body, and resolves to the parsed body', async () => {
    const { calls, api } = recorder();
    expect(await api.status()).toEqual({ tickers: [ROW] } as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/price-bars/status');
    expect(calls[0]!.init?.method).toBeUndefined();
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('status sends no Authorization header without a token', async () => {
    const calls: { init?: RequestInit }[] = [];
    const http: Http = async (_url, init) => {
      calls.push({ init });
      return Response.json({ tickers: [] });
    };
    await createPriceBarsApi(http, { getToken: () => null }).status();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBeNull();
  });

  test('restart sends POST /api/price-bars/:ticker/restart with the session header and no body, and resolves to nothing', async () => {
    const { calls, api } = recorder(200, { ok: true });
    expect(await api.restart('QID')).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/price-bars/QID/restart');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('restart rejects with the ApiError of a 404 or a 409, and with NetworkError when the fetch throws', async () => {
    expect(await recorder(404, { error: 'not-found' }).api.restart('X').catch((e: unknown) => e)).toMatchObject({ status: 404, code: 'not-found' });
    expect(await recorder(409, { error: 'not-held' }).api.restart('X').catch((e: unknown) => e)).toMatchObject({ status: 409, code: 'not-held' });
    const http: Http = async () => {
      throw new TypeError('offline');
    };
    expect(await createPriceBarsApi(http, { getToken: () => 't' }).restart('X').catch((e: unknown) => e)).toBeInstanceOf(NetworkError);
  });

  test('ready sends GET /api/price-bars/:ticker/ready with the ticker encoded and resolves to the parsed body', async () => {
    const ready = { bars30m: 'done', bars1h: 'needed', held: false };
    const { calls, api } = recorder(200, ready);
    expect(await api.ready('BRK.B/x')).toEqual(ready as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/price-bars/BRK.B%2Fx/ready');
    expect(calls[0]!.init?.method).toBeUndefined();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('collect sends POST /api/price-bars/:ticker/collect with the size and resolves to the count', async () => {
    const { calls, api } = recorder(200, { ok: true, count: 2311 });
    expect(await api.collect('LABU', '30m')).toEqual({ ok: true, count: 2311 });
    expect(calls[0]!.url).toBe('/api/price-bars/LABU/collect');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ size: '30m' });
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
    expect(new Headers(calls[0]!.init?.headers).get('content-type')).toBe('application/json');
  });

  test('ready and collect reject with the ApiError of an error body', async () => {
    expect(await recorder(400, { error: 'invalid-ticker' }).api.ready('X').catch((e: unknown) => e)).toMatchObject({ status: 400, code: 'invalid-ticker' });
    for (const [status, code] of [[409, 'bars-30m-first'], [409, 'ticker-held'], [404, 'unknown-symbol'], [404, 'no-candles'], [502, 'try-again'], [503, 'off']] as const) {
      expect(await recorder(status, { error: code }).api.collect('X', '1h').catch((e: unknown) => e)).toMatchObject({ status, code });
    }
  });

  const malformed: [string, unknown][] = [
    ['an empty object', {}],
    ['an array', []],
    ['tickers that are not an array', { tickers: 'x' }],
    ['a null ticker row', { tickers: [null] }],
  ];
  for (const [name, body] of malformed) {
    test(`a 200 with ${name} rejects as http-200`, async () => {
      const err = await recorder(200, body).api.status().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({ status: 200, code: 'http-200' });
    });
  }

  test('a 200 with a non-JSON body rejects with an ApiError', async () => {
    const http: Http = async () => new Response('<html>sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    const err = await createPriceBarsApi(http, { getToken: () => 't' }).status().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
  });

  test('a 401 rejects with the ApiError the pages turn into the sign-in page', async () => {
    const err = await recorder(401, { error: 'unauthorized' }).api.status().catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 401, code: 'unauthorized' });
  });

  test('a fetch that throws rejects with NetworkError', async () => {
    const http: Http = async () => {
      throw new TypeError('offline');
    };
    const err = await createPriceBarsApi(http, { getToken: () => 't' }).status().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkError);
  });
});
