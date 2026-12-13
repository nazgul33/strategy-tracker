import { describe, expect, test } from 'bun:test';

import { createApi } from './api';
import type { Http } from './api';

describe('test sample wire contract', () => {
  const record = (res: () => Response = () => Response.json({ ok: true })) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const http: Http = async (url, init) => {
      calls.push({ url, init });
      return res();
    };
    return { calls, api: createApi(http, { getToken: () => 't' }) };
  };
  const body = (c: { init?: RequestInit }) => JSON.parse(String(c.init?.body));

  test('visionSampleReads GETs the reads of the call behind a screenshot', async () => {
    const { calls, api } = record(() => Response.json({ marked: false, reads: [] }));
    await expect(api.visionSampleReads(3)).resolves.toEqual({ marked: false, reads: [] });
    expect(calls[0]!.url).toBe('/api/vision-reviews/3/sample-reads');
    expect(calls[0]!.init?.method).toBeUndefined();
  });

  test('markVisionSample POSTs the chosen read ids; unmarkVisionSample DELETEs the mark', async () => {
    const { calls, api } = record();
    await expect(api.markVisionSample(3, [4, 9])).resolves.toBeUndefined();
    await expect(api.unmarkVisionSample(3)).resolves.toBeUndefined();
    expect(calls.map((c) => [c.init?.method, c.url])).toEqual([['POST', '/api/vision-reviews/3/sample'], ['DELETE', '/api/vision-reviews/3/sample']]);
    expect(body(calls[0]!)).toEqual({ reads: [4, 9] });
  });

  test('maskVisionImage POSTs rectangles in image pixels', async () => {
    const { calls, api } = record();
    await expect(api.maskVisionImage(3, [[1, 2, 30, 40]])).resolves.toBeUndefined();
    expect(calls[0]!.url).toBe('/api/vision-reviews/3/mask');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(body(calls[0]!)).toEqual({ rects: [[1, 2, 30, 40]] });
  });
});
