import { describe, expect, test } from 'bun:test';

import { ApiError } from './api';
import type { Http } from './api';
import { createSplitCalendarApi } from './api.splitcalendar';

const BOARD = { decisions: [], entries: [], readAt: '2026-12-01T13:00:00.000Z', stale: false };

function recorder(status = 200, body: unknown = BOARD) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  };
  return { calls, api: createSplitCalendarApi(http, { getToken: () => 't' }) };
}

describe('splitCalendarApi', () => {
  test('board sends GET /api/split-calendar with the session header and no body, and resolves to the parsed body', async () => {
    const { calls, api } = recorder();
    expect(await api.board()).toEqual(BOARD);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/split-calendar');
    expect(calls[0]!.init?.method).toBeUndefined();
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('a board without refusal or never read is still a board; with a refusal it is passed through', async () => {
    expect(await recorder(200, { ...BOARD, readAt: null }).api.board()).toEqual({ ...BOARD, readAt: null });
    expect(await recorder(200, { ...BOARD, refusal: null }).api.board()).toEqual({ ...BOARD, refusal: null });
    const refusal = {
      token: 'a1b2c3d4e5f6', since: '2026-12-09T13:00:00.000Z', listed: 12, missing: 9,
      examples: [{ ticker: 'AAA', effectiveOn: '2026-12-15' }], answer: null, answeredAt: null,
    };
    expect(await recorder(200, { ...BOARD, refusal }).api.board()).toEqual({ ...BOARD, refusal });
    expect(await recorder(200, { ...BOARD, refusal: 'x' }).api.board().catch((e: unknown) => e)).toMatchObject({ status: 200, code: 'http-200' });
  });

  test('answerRefusal sends the action and the token and maps 200 and 409', async () => {
    const { calls, api } = recorder(200, { result: 'accepted-later' });
    expect(await api.answerRefusal('accept', 'a1b2c3d4e5f6')).toBe('accepted-later');
    expect(calls[0]!.url).toBe('/api/split-calendar/refusal');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ action: 'accept', token: 'a1b2c3d4e5f6' });
    const headers = new Headers(calls[0]!.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer t');
    expect(headers.get('content-type')).toBe('application/json');
    for (const result of ['accepted', 'kept', 'stale'] as const) {
      expect(await recorder(200, { result }).api.answerRefusal('keep', 'a1b2c3d4e5f6')).toBe(result);
    }
    expect(await recorder(409, { error: 'stale' }).api.answerRefusal('keep', 'a1b2c3d4e5f6')).toBe('stale');
  });

  test('answerRefusal rejects with the ApiError of any other failure, and of a 200 that is not an answer', async () => {
    expect(await recorder(503, { error: 'off' }).api.answerRefusal('keep', 'a1b2c3d4e5f6').catch((e: unknown) => e)).toMatchObject({ status: 503, code: 'off' });
    expect(await recorder(400, { error: 'invalid-body' }).api.answerRefusal('keep', 'a1b2c3d4e5f6').catch((e: unknown) => e)).toMatchObject({ status: 400, code: 'invalid-body' });
    expect(await recorder(200, { ok: true }).api.answerRefusal('keep', 'a1b2c3d4e5f6').catch((e: unknown) => e)).toMatchObject({ status: 200, code: 'http-200' });
  });

  test('decide sends POST /api/split-calendar/:id/decision with the action as a JSON body and the session header', async () => {
    const { calls, api } = recorder(200, { ok: true });
    expect(await api.decide(7, 'dismiss')).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/split-calendar/7/decision');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ action: 'dismiss' });
    const headers = new Headers(calls[0]!.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer t');
    expect(headers.get('content-type')).toBe('application/json');
  });

  const malformed: [string, unknown][] = [
    ['an empty object', {}],
    ['an array', []],
    ['decisions that are not an array', { ...BOARD, decisions: 'x' }],
    ['a null entry', { ...BOARD, entries: [null] }],
    ['no stale flag', { decisions: [], entries: [], readAt: null }],
    ['a readAt that is a number', { ...BOARD, readAt: 5 }],
  ];
  for (const [name, body] of malformed) {
    test(`a 200 with ${name} rejects as http-200`, async () => {
      const err = await recorder(200, body).api.board().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({ status: 200, code: 'http-200' });
    });
  }
});
