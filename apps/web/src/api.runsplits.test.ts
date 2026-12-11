import { describe, expect, test } from 'bun:test';

import { ApiError, NetworkError } from './api';
import type { Http } from './api';
import { createRunSplitsApi } from './api.runsplits';
import type { RunSplitViewDto } from './api.runsplits.types';

const VIEW: RunSplitViewDto = {
  hold: { effectiveOn: '2026-12-08', numerator: 1, denominator: 10, recorded: false, source: 'calendar' },
  prefill: { sharesBefore: 45, close: { price: '50000', terms: 'old' }, sharesAfter: 4, cashInLieuCents: 2500 },
  answers: [],
};

function recorder(status = 200, body: unknown = VIEW) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return status === 204 ? new Response(null, { status }) : Response.json(body, { status });
  };
  return { calls, api: createRunSplitsApi(http, { getToken: () => 't' }) };
}

describe('runSplitsApi', () => {
  test('get sends GET /api/runs/:id/split with the session header and resolves to the view', async () => {
    const { calls, api } = recorder();
    expect(await api.get(7)).toEqual(VIEW);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/runs/7/split');
    expect(calls[0]!.init?.method).toBeUndefined();
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('a 200 that is not a view rejects as http-200', async () => {
    for (const body of [{}, [], { hold: null, prefill: null }, { hold: 'x', prefill: null, answers: [] }, { hold: null, prefill: null, answers: [null] }]) {
      expect(await recorder(200, body).api.get(1).catch((e: unknown) => e)).toMatchObject({ status: 200, code: 'http-200' });
    }
  });

  test('answer posts the body as JSON to /api/runs/:id/split-answers and resolves to the stored answer', async () => {
    const answer = { id: 3, runId: 7, kind: 'edited', effectiveOn: '2026-12-08' };
    const { calls, api } = recorder(201, { answer });
    const body = { effectiveOn: '2026-12-08', kind: 'edited', sharesBefore: 45, sharesAfter: 5, cashInLieuCents: 1240 } as const;
    expect(await api.answer(7, body)).toEqual(answer as never);
    expect(calls[0]!.url).toBe('/api/runs/7/split-answers');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(body);
    const headers = new Headers(calls[0]!.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer t');
    expect(headers.get('content-type')).toBe('application/json');
  });

  test('an answer response without an answer rejects as http-201', async () => {
    const err = await recorder(201, { ok: true }).api.answer(7, { effectiveOn: '2026-12-08', kind: 'none', sharesBefore: 0 }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 201, code: 'http-201' });
  });

  test('takeBack sends DELETE /api/runs/:id/split-answers/:answerId and resolves on a 204', async () => {
    const { calls, api } = recorder(204);
    expect(await api.takeBack(7, 3)).toBeUndefined();
    expect(calls[0]!.url).toBe('/api/runs/7/split-answers/3');
    expect(calls[0]!.init?.method).toBe('DELETE');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test.each(['split-held', 'split-answered', 'split-fills-after', 'split-stale', 'split-answer-used', 'split-not-held'] as const)(
    'a 409 %s rejects with its ApiError',
    async (code) => {
      const { api } = recorder(409, { error: code });
      const body = { effectiveOn: '2026-12-08', kind: 'none', sharesBefore: 0 } as const;
      expect(await api.answer(7, body).catch((e: unknown) => e)).toMatchObject({ status: 409, code });
      expect(await api.takeBack(7, 3).catch((e: unknown) => e)).toBeInstanceOf(ApiError);
    },
  );

  test('a fetch that throws rejects with NetworkError', async () => {
    const http: Http = async () => {
      throw new TypeError('offline');
    };
    const api = createRunSplitsApi(http, { getToken: () => 't' });
    expect(await api.get(1).catch((e: unknown) => e)).toBeInstanceOf(NetworkError);
    expect(await api.takeBack(1, 2).catch((e: unknown) => e)).toBeInstanceOf(NetworkError);
  });
});
