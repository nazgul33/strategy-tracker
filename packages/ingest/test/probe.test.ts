import { expect, test } from 'bun:test';
import { probeVision } from '@st/ingest/probe';

const CFG = { baseUrl: 'http://x/v1', apiKey: 'k', model: 'm' };
const okBody = { model: 'served-m', choices: [{ message: { role: 'assistant', content: 'OK' } }] };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('one minimal chat-completions call: the model, a short text message, 5 tokens, the key as a bearer', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply(okBody); }) as unknown as typeof fetch;
  const r = await probeVision(CFG, f, new AbortController().signal);
  expect(r).toMatchObject({ ok: true, model: 'served-m' });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.url).toBe('http://x/v1/chat/completions');
  expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer k');
  const body = JSON.parse(String(calls[0]!.init.body));
  expect(body.model).toBe('m');
  expect(body.max_tokens).toBe(5);
  expect(body.messages).toHaveLength(1);
  expect(typeof body.messages[0].content).toBe('string');
  expect(body.response_format).toBeUndefined();
});

test('ms is the round trip, and model is null when the server echoes none', async () => {
  const f = (async () => { await new Promise((r) => setTimeout(r, 30)); return reply({ choices: [{ message: { content: 'OK' } }] }); }) as unknown as typeof fetch;
  const r = await probeVision(CFG, f, new AbortController().signal);
  expect(r.ok).toBe(true);
  if (r.ok) {
    expect(r.model).toBeNull();
    expect(r.ms).toBeGreaterThanOrEqual(25);
    expect(r.ms).toBeLessThan(2000);
  }
});

test('a reply whose text is empty is still a connection (a reasoning model may answer nothing in 5 tokens)', async () => {
  const f = (async () => reply({ model: 'm', choices: [{ message: { content: null } }] })) as unknown as typeof fetch;
  expect((await probeVision(CFG, f, new AbortController().signal)).ok).toBe(true);
});

test('a 200 answer with no reply is not a connection: incompatible, or http with the error it states', async () => {
  const probe = (body: unknown) => probeVision(CFG, (async () => reply(body)) as unknown as typeof fetch, new AbortController().signal);
  expect(await probe({ hello: 1 })).toEqual({ ok: false, reason: 'incompatible', detail: 'no content' });
  expect(await probe({ error: 'model not loaded' })).toEqual({ ok: false, reason: 'http', detail: 'http 200: model not loaded' });
});

test('a refusal is http with the extractor detail, the key masked', async () => {
  const key = 'sk-LONGSECRETKEY-9c2e';
  const f = (async () => reply({ error: { message: `bad key ${key}.` } }, 401)) as unknown as typeof fetch;
  const r = await probeVision({ ...CFG, apiKey: key }, f, new AbortController().signal);
  expect(r).toEqual({ ok: false, reason: 'http', detail: 'http 401: bad key sk-L....9c2e.' });
});

test('an abort while the call hangs is a timeout, even when the fetch ignores the signal', async () => {
  const never = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
  const c = new AbortController();
  setTimeout(() => c.abort(), 20);
  expect(await probeVision(CFG, never, c.signal)).toEqual({ ok: false, reason: 'timeout', detail: 'vision timed out' });
});
