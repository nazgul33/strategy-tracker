import { expect, test } from 'bun:test';
import { listModels } from '@st/ingest/models';

const CFG = { baseUrl: 'http://x/v1', apiKey: 'k' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const list = (f: unknown, cfg = CFG, signal = new AbortController().signal) => listModels(cfg, f as typeof fetch, signal);

test('one GET of /models with no body, the key as a bearer', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  await list(async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply({ data: [] }); });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe('http://x/v1/models');
  expect(calls[0]!.init.method).toBe('GET');
  expect(calls[0]!.init.body).toBeUndefined();
  expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer k');
});

test('no key, no Authorization header', async () => {
  let headers: Record<string, string> = {};
  await list(async (_u: string, init: RequestInit) => { headers = init.headers as Record<string, string>; return reply({ data: [] }); }, { ...CFG, apiKey: '' });
  expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain('authorization');
});

test('the ids are trimmed, shown once each and sorted; what is not a name is left out', async () => {
  const data = [{ id: 'b' }, { id: ' a ' }, { id: 'b' }, { id: '' }, { id: 5 }, null];
  expect(await list(async () => reply({ data }))).toEqual({ ok: true, models: ['a', 'b'] });
});

test('an id the key masking would change is left out, listed as the key or holding it', async () => {
  const key = 'sk-LONGSECRETKEY-9c2e';
  const data = [{ id: 'a' }, { id: key }, { id: `org/${key}:latest` }, { id: 'b' }];
  expect(await list(async () => reply({ data }), { ...CFG, apiKey: key })).toEqual({ ok: true, models: ['a', 'b'] });
});

test('a key too short to be masked hides no name', async () => {
  const data = [{ id: 'sk-12345' }, { id: 'org/sk-12345' }];
  expect(await list(async () => reply({ data }), { ...CFG, apiKey: 'sk-12345' })).toEqual({ ok: true, models: ['org/sk-12345', 'sk-12345'] });
});

test('an empty list is a success', async () => {
  expect(await list(async () => reply({ data: [] }))).toEqual({ ok: true, models: [] });
});

test('404 and 405 are no-list', async () => {
  for (const status of [404, 405]) {
    expect(await list(async () => reply({ error: { message: 'nope' } }, status))).toEqual({ ok: false, reason: 'no-list', detail: `http ${status}: nope` });
  }
});

test('another refusal is http, the key masked', async () => {
  const key = 'sk-LONGSECRETKEY-9c2e';
  const r = await list(async () => reply({ error: { message: `bad key ${key}.` } }, 401), { ...CFG, apiKey: key });
  expect(r).toEqual({ ok: false, reason: 'http', detail: 'http 401: bad key sk-L....9c2e.' });
});

test('an unreachable host is http with the error text', async () => {
  expect(await list(async () => { throw new Error('connect ECONNREFUSED'); })).toEqual({ ok: false, reason: 'http', detail: 'connect ECONNREFUSED' });
});

test('a 200 with no data array is no-list', async () => {
  for (const body of [{ hello: 1 }, { data: 'a' }, null]) {
    expect(await list(async () => reply(body))).toEqual({ ok: false, reason: 'no-list', detail: 'no model list' });
  }
});

test('a 200 that states an error is http', async () => {
  expect(await list(async () => reply({ error: 'x' }))).toEqual({ ok: false, reason: 'http', detail: 'http 200: x' });
});

test('a 200 that is not json is incompatible', async () => {
  const r = await list(async () => new Response('<html>hi</html>', { status: 200 }));
  expect(r).toEqual({ ok: false, reason: 'incompatible', detail: 'response body not json' });
});

test('a body over 1 MB is incompatible', async () => {
  const r = await list(async () => new Response('x'.repeat(1_048_577), { status: 200 }));
  expect(r).toEqual({ ok: false, reason: 'incompatible', detail: 'response body too large' });
});

test('an abort while the call hangs is a timeout, even when the fetch ignores the signal', async () => {
  const c = new AbortController();
  setTimeout(() => c.abort(), 20);
  expect(await list(() => new Promise<Response>(() => {}), CFG, c.signal)).toEqual({ ok: false, reason: 'timeout', detail: 'vision timed out' });
});

test('an abort that makes the fetch throw is a timeout, not http', async () => {
  const c = new AbortController();
  const f = (_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  setTimeout(() => c.abort(), 20);
  expect(await list(f, CFG, c.signal)).toEqual({ ok: false, reason: 'timeout', detail: 'vision timed out' });
});

test('an already aborted signal is a timeout with no call', async () => {
  let calls = 0;
  const c = new AbortController();
  c.abort();
  expect(await list(async () => { calls++; return reply({ data: [] }); }, CFG, c.signal)).toEqual({ ok: false, reason: 'timeout', detail: 'vision timed out' });
  expect(calls).toBe(0);
});

test('the time limit covers the body: a 200 whose stream never closes is a timeout', async () => {
  const c = new AbortController();
  const stream = new ReadableStream<Uint8Array>({ start: (s) => s.enqueue(new TextEncoder().encode('{"data":[')) });
  setTimeout(() => c.abort(), 20);
  expect(await list(async () => new Response(stream, { status: 200 }), CFG, c.signal)).toEqual({ ok: false, reason: 'timeout', detail: 'vision timed out' });
});
