import { describe, expect, test } from 'bun:test';

import type { Http } from './api';
import { createIbApi } from './api.ib';
import { entry, EDITED } from './testing/visionReview';

function recorder(status = 200, body: unknown = { ok: true }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const http: Http = async (url, init) => {
    calls.push({ url, init });
    return Response.json(body, { status });
  };
  return { calls, api: createIbApi(http, { getToken: () => 't' }) };
}

describe('IbApi Vision review', () => {
  test('listVisionReviews unwraps the entries of GET /api/ib/vision-reviews', async () => {
    const kept = entry(3, [EDITED]);
    const { calls, api } = recorder(200, { entries: [kept] });
    await expect(api.listVisionReviews()).resolves.toEqual([kept]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/ib/vision-reviews');
    expect(calls[0]!.init?.method).toBeUndefined();
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer t');
  });

  test('deleteVisionReview DELETEs the capture and resolves to undefined', async () => {
    const { calls, api } = recorder();
    await expect(api.deleteVisionReview(5)).resolves.toBeUndefined();
    expect(calls[0]!.url).toBe('/api/ib/vision-reviews/5');
    expect(calls[0]!.init?.method).toBe('DELETE');
  });

  test('a capture that is gone keeps its code', async () => {
    const { api } = recorder(404, { error: 'not-found' });
    await expect(api.deleteVisionReview(6)).rejects.toMatchObject({ status: 404, code: 'not-found' });
  });
});
