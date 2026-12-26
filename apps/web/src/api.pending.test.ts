import { describe, expect, test } from 'bun:test';

import { createApi } from './api';
import type { Http } from './api';

describe('pending review wire contract', () => {
  const record = (res: () => Response = () => Response.json({ ok: true })) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const http: Http = async (url, init) => {
      calls.push({ url, init });
      return res();
    };
    return { calls, api: createApi(http, { getToken: () => 't' }) };
  };
  const body = (c: { init?: RequestInit }) => JSON.parse(String(c.init?.body));

  test('rejectPending sends keepImage only when true', async () => {
    const { calls, api } = record();
    await api.rejectPending(3);
    await api.rejectPending(3, true);
    expect(calls.map((c) => c.url)).toEqual(['/api/mr/pending/3/reject', '/api/mr/pending/3/reject']);
    expect(body(calls[0]!)).toEqual({});
    expect(body(calls[1]!)).toEqual({ keepImage: true });
  });

  test('rejectPending resolves to undefined: the answer carries no archive flag', async () => {
    const { api } = record(() => Response.json({ ok: true }));
    await expect(api.rejectPending(3, true)).resolves.toBeUndefined();
  });

  test('listVisionReviews unwraps the entries of GET /api/vision-reviews?strategy= for each strategy', async () => {
    const entry = { captureId: 5, runId: 1, ticker: 'AAPL', createdAt: '2026-11-02T14:00:00Z', mime: 'image/png', byteLen: 9, fills: [], model: 'm', promptVersion: 'p', masked: false, sampleMarked: false };
    const { calls, api } = record(() => Response.json({ entries: [entry] }));
    for (const strategy of ['mr', 'ib', 'vr'] as const) await expect(api.listVisionReviews(strategy)).resolves.toEqual([entry]);
    expect(calls.map((c) => c.url)).toEqual(['/api/vision-reviews?strategy=mr', '/api/vision-reviews?strategy=ib', '/api/vision-reviews?strategy=vr']);
    expect(calls[0]!.init?.method).toBeUndefined();
  });

  test('visionSummary GETs the summary of a strategy, for a period (the server counts the days)', async () => {
    const { calls, api } = record(() => Response.json({ calls: 4 }));
    await expect(api.visionSummary('vr', 'all')).resolves.toEqual({ calls: 4 } as never);
    await api.visionSummary('ib', '7');
    expect(calls.map((c) => c.url)).toEqual(['/api/vision-reviews/summary?strategy=vr&days=all', '/api/vision-reviews/summary?strategy=ib&days=7']);
  });

  test('deleteVisionReview DELETEs the capture and maps 404 and 409 to ApiError', async () => {
    const { calls, api } = record();
    await expect(api.deleteVisionReview(5)).resolves.toBeUndefined();
    expect(calls[0]!.url).toBe('/api/vision-reviews/5');
    expect(calls[0]!.init?.method).toBe('DELETE');
    const missing = record(() => Response.json({ error: 'not-found' }, { status: 404 }));
    await expect(missing.api.deleteVisionReview(6)).rejects.toMatchObject({ status: 404, code: 'not-found' });
    const sample = record(() => Response.json({ error: 'sample-marked' }, { status: 409 }));
    await expect(sample.api.deleteVisionReview(7)).rejects.toMatchObject({ status: 409, code: 'sample-marked' });
  });

  test('captureImageUrl is a plain path and makes no request', () => {
    const { calls, api } = record();
    expect(api.captureImageUrl(12)).toBe('/api/captures/12/image');
    expect(calls).toHaveLength(0);
  });
});

describe('the MR pending view, its press and a waiting row edit', () => {
  const record = (res: () => Response) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const http: Http = async (url, init) => {
      calls.push({ url, init });
      return res();
    };
    return { calls, api: createApi(http, { getToken: () => 't' }) };
  };
  const body = (c: { init?: RequestInit }) => JSON.parse(String(c.init?.body));

  test('pendingView GETs /api/mr/pending/view and /api/mr/pending/view?runId=3', async () => {
    const answer = { today: '2026-12-15', runs: [] };
    const { calls, api } = record(() => Response.json(answer));
    await expect(api.pendingView()).resolves.toEqual(answer);
    await api.pendingView(3);
    expect(calls.map((c) => c.url)).toEqual(['/api/mr/pending/view', '/api/mr/pending/view?runId=3']);
    expect(calls[0]!.init?.method).toBeUndefined();
  });

  test('confirmChecked POSTs /api/mr/runs/3/pending/confirm-checked', async () => {
    const answer = { days: [], ask: null };
    const { calls, api } = record(() => Response.json(answer));
    const press = { groups: [{ day: '2026-12-08', side: 'sell' as const, version: '0123456789abcdef', take: [{ key: 'L9', bucketIdx: 3 }], delete: [], settle: null, keep: ['L9'] }] };
    await expect(api.confirmChecked(3, press)).resolves.toEqual(answer);
    expect(calls[0]!.url).toBe('/api/mr/runs/3/pending/confirm-checked');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(body(calls[0]!)).toEqual(press);
  });

  test('updatePending PUTs /api/mr/pending/9', async () => {
    const { calls, api } = record(() => new Response(null, { status: 204 }));
    await expect(api.updatePending(9, { side: 'sell', shares: 4, price: '12.3456', fee: null, filledOn: '2026-12-08' })).resolves.toBeUndefined();
    await api.updatePending(9, { side: 'buy', shares: 4, price: '12.34', fee: '0.33', filledOn: '2026-12-08' });
    expect(calls[0]!.url).toBe('/api/mr/pending/9');
    expect(calls[0]!.init?.method).toBe('PUT');
    // An empty fee travels as null: the automatic fee.
    expect(body(calls[0]!)).toEqual({ side: 'sell', shares: 4, price: '12.3456', fee: null, filledOn: '2026-12-08' });
    expect(body(calls[1]!).fee).toBe('0.33');
    const gone = record(() => Response.json({ error: 'not-pending' }, { status: 409 }));
    await expect(gone.api.updatePending(9, { side: 'buy', shares: 1, price: '1', fee: null, filledOn: '2026-12-08' })).rejects.toMatchObject({ status: 409, code: 'not-pending' });
  });
});
