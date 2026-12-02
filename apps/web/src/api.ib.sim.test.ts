import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from './api';
import type { Http } from './api';
import { createIbSimApi, type IbSimApi } from './api.ib.sim';
import type { IbSimBody } from './api.ib.sim.types';

const BODY: IbSimBody = {
  ticker: 'LABU',
  from: '2025-01-02',
  to: '2025-12-31',
  splits: 40,
  poolCents: 1_000_000,
  volatilityPpm: 150_000,
  takeProfitPpm: 150_000,
  takeProfitType: 'normal',
  acceptancePpm: 300_000,
  firstBigPpm: 100_000,
  midBigPpm: 150_000,
  ladderCoverPpm: 300_000,
  ladderMaxRows: 30,
  compounding: false,
  costPpm: 700,
};

function recorder(status = 200, body: unknown = { id: 4 }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return status === 204 ? new Response(null, { status }) : Response.json(body, { status });
  };
  return { calls, api: createIbSimApi(http, { getToken: () => 't' }) };
}

type Row = [label: string, call: (api: IbSimApi) => Promise<unknown>, method: string | undefined, url: string, body?: unknown];

const ROWS: Row[] = [
  ['list', (a) => a.list(), undefined, '/api/ib/sims'],
  ['get', (a) => a.get(7), undefined, '/api/ib/sims/7'],
  ['days with a limit', (a) => a.days(7, 2, 20, 50), undefined, '/api/ib/sims/7/cycles/2/days?offset=20&limit=50'],
  ['days without a limit', (a) => a.days(7, 1, 0), undefined, '/api/ib/sims/7/cycles/1/days?offset=0'],
  ['day', (a) => a.day(7, '2025-03-04'), undefined, '/api/ib/sims/7/days/2025-03-04'],
  [
    'dailyPrices',
    (a) => a.dailyPrices({ ticker: 'LABU', from: '2025-01-02', to: '2025-12-31' }),
    'POST',
    '/api/ib/sims/daily-prices',
    { ticker: 'LABU', from: '2025-01-02', to: '2025-12-31' },
  ],
  ['run', (a) => a.run(BODY), 'POST', '/api/ib/sims', BODY],
  ['remove', (a) => a.remove(7), 'DELETE', '/api/ib/sims/7'],
];

describe('IbSimApi verbs, URLs and bodies', () => {
  for (const [label, call, method, url, body] of ROWS) {
    test(label, async () => {
      const { calls, api } = recorder(label === 'remove' ? 204 : 200, { ok: true });
      await call(api);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe(url);
      expect(calls[0]!.init?.method).toBe(method);
      expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
      if (body === undefined) expect(calls[0]!.init?.body === undefined || calls[0]!.init?.body === '{}').toBe(true);
      else expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(body);
    });
  }

  test('the answers are the parsed bodies; remove resolves to nothing', async () => {
    expect(await recorder(200, [{ id: 3 }]).api.list()).toEqual([{ id: 3 }] as never);
    expect(await recorder(200, { id: 9 }).api.run(BODY)).toEqual({ id: 9 });
    expect(await recorder(200, { days: [], total: 0 }).api.days(1, 1, 0)).toEqual({ days: [], total: 0 });
    expect(await recorder(204).api.remove(7)).toBeUndefined();
  });

  test('an error body becomes an ApiError with its code', async () => {
    expect(await recorder(409, { error: 'ticker-held' }).api.run(BODY).catch((e: unknown) => e)).toMatchObject({ status: 409, code: 'ticker-held' });
    expect(await recorder(409, { error: 'bars-not-ready' }).api.run(BODY).catch((e: unknown) => e)).toMatchObject({ status: 409, code: 'bars-not-ready' });
    expect(await recorder(422, { error: 'not-enough-bars' }).api.run(BODY).catch((e: unknown) => e)).toMatchObject({ status: 422, code: 'not-enough-bars' });
    expect(await recorder(502, { error: 'market-data:http' }).api.dailyPrices({ ticker: 'X', from: 'a', to: 'b' }).catch((e: unknown) => e)).toMatchObject({
      status: 502,
      code: 'market-data:http',
    });
    expect(await recorder(400, { error: 'invalid from' }).api.run(BODY).catch((e: unknown) => e)).toBeInstanceOf(ApiError);
    expect(await recorder(404, { error: 'not-found' }).api.get(1).catch((e: unknown) => e)).toMatchObject({ status: 404, code: 'not-found' });
    expect(await recorder(404, { error: 'not-found' }).api.remove(1).catch((e: unknown) => e)).toMatchObject({ status: 404, code: 'not-found' });
  });

  test('a fetch that throws rejects with NetworkError', async () => {
    const http: Http = async () => {
      throw new TypeError('offline');
    };
    expect(await createIbSimApi(http, { getToken: () => 't' }).list().catch((e: unknown) => e)).toBeInstanceOf(NetworkError);
  });

  test('no Authorization header without a token', async () => {
    const calls: { init?: RequestInit }[] = [];
    const http: Http = async (_url, init) => {
      calls.push({ init });
      return Response.json([]);
    };
    await createIbSimApi(http, { getToken: () => null }).list();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBeNull();
  });
});
