import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from './api';
import type { Http } from './api';
import { createRunBrokerApi } from './api.runBroker';
import { brokerOrder, runBroker } from './testing/runBroker';

function recorder(status = 200, body: unknown = { broker: null }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  };
  return { calls, api: createRunBrokerApi(http) };
}

describe('runBrokerApi', () => {
  test('get reads the broker object, and null for { broker: null }, [] or an object without broker', async () => {
    const broker = runBroker({ orders: [brokerOrder()] });
    const { calls, api } = recorder(200, { broker });
    expect(await api.get(7)).toEqual(broker);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/runs/7/broker');
    expect(calls[0]!.init?.method).toBeUndefined();

    for (const body of [{ broker: null }, [], {}, { id: 7, name: 'a run' }, { broker: 'meritz' }, { broker: [] }]) {
      expect(await recorder(200, body).api.get(7)).toBeNull();
    }
  });

  test('get rejects on a 404 and on a dropped connection', async () => {
    const err = await recorder(404, { error: 'not found' }).api.get(7).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 404, code: 'not found' });

    const offline: Http = async () => {
      throw new TypeError('offline');
    };
    expect(await createRunBrokerApi(offline).get(7).catch((e: unknown) => e)).toBeInstanceOf(NetworkError);
  });

  test("answer posts { to } to the ask's address", async () => {
    const answer = { answered: 'now', route: 'run', runId: 7 } as const;
    const { calls, api } = recorder(200, answer);
    expect(await api.answer(7, 42, 'run')).toEqual(answer);
    expect(calls[0]!.url).toBe('/api/runs/7/broker/asks/42');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ to: 'run' });
    expect(new Headers(calls[0]!.init?.headers).get('content-type')).toBe('application/json');

    const personal = recorder(200, { answered: 'before', route: 'personal', runId: null });
    expect(await personal.api.answer(7, 42, 'personal')).toEqual({ answered: 'before', route: 'personal', runId: null });
    expect(JSON.parse(String(personal.calls[0]!.init?.body))).toEqual({ to: 'personal' });
  });

  test('a 409 route-stale rejects with its ApiError', async () => {
    const err = await recorder(409, { error: 'route-stale' }).api.answer(7, 42, 'run').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'route-stale' });
  });
});
