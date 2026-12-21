import { describe, expect, test } from 'bun:test';

import { ApiError } from './api';
import type { Http } from './api';
import { createBrokerApi } from './api.broker';
import type { BrokerCheckDto } from './api.broker.types';
import { accountsList, brokerAccount } from './testing/brokerAccounts';

function recorder(status = 200, body: unknown = accountsList()) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  };
  return { calls, api: createBrokerApi(http, { getToken: () => 't' }) };
}

describe('brokerApi', () => {
  test('list sends the token and validates the body', async () => {
    const { calls, api } = recorder();
    expect(await api.list()).toEqual(accountsList());
    expect(calls[0]!.url).toBe('/api/broker/accounts');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
    const err = await recorder(200, []).api.list().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 200, code: 'http-200' });
    expect(await recorder(200, { storable: true, platforms: [], accounts: [null] }).api.list().catch((e: unknown) => e)).toMatchObject({ code: 'http-200' });
  });

  test('add is POST with JSON', async () => {
    const { calls, api } = recorder(201, brokerAccount());
    const input = { nickname: 'Main US', platform: 'meritz', accountNumber: '12345678', credentials: { appKey: 'K' } };
    expect(await api.add(input)).toEqual(brokerAccount());
    expect(calls[0]!.url).toBe('/api/broker/accounts');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(input);
    expect(new Headers(calls[0]!.init?.headers).get('content-type')).toBe('application/json');
  });

  test('edit is PATCH with JSON', async () => {
    const { calls, api } = recorder(200, brokerAccount());
    await api.edit(3, { nickname: 'Main', credentials: {} });
    expect(calls[0]!.url).toBe('/api/broker/accounts/3');
    expect(calls[0]!.init?.method).toBe('PATCH');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ nickname: 'Main', credentials: {} });
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('remove is DELETE', async () => {
    const { calls, api } = recorder(200, { ok: true });
    expect(await api.remove(3)).toBeUndefined();
    expect(calls[0]!.url).toBe('/api/broker/accounts/3');
    expect(calls[0]!.init?.method).toBe('DELETE');
  });

  test('test is POST to /:id/test', async () => {
    const answer: { check: BrokerCheckDto; checkedAt: string } = { check: { ok: false, reason: 'login', code: 'EGW00103', detail: 'bad key' }, checkedAt: '2026-12-21T14:00:00.000Z' };
    const { calls, api } = recorder(200, answer);
    expect(await api.test(3)).toEqual(answer);
    expect(calls[0]!.url).toBe('/api/broker/accounts/3/test');
    expect(calls[0]!.init?.method).toBe('POST');
  });

  test('a 409 keeps its body', async () => {
    const err = await recorder(409, { error: 'account-in-use', runs: [{ id: 7, name: 'TQQQ IB' }] }).api.remove(3).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 409, code: 'account-in-use' });
    expect((err as ApiError).body.runs).toEqual([{ id: 7, name: 'TQQQ IB' }]);
  });
});
