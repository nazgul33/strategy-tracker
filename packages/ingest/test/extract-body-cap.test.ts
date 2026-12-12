import { describe, expect, test } from 'bun:test';
import { extractFills } from '@st/ingest';

const CFG = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };
const IMG = [{ base64: 'AAA', mime: 'image/png' }];

function endless(state: { cancelled: boolean; pulled: number }) {
  const chunk = new TextEncoder().encode('x'.repeat(65536));
  return new ReadableStream<Uint8Array>({
    pull(c) {
      state.pulled++;
      if (state.pulled > 1000) throw new Error('read past any sane cap');
      c.enqueue(chunk);
    },
    cancel() {
      state.cancelled = true;
    },
  });
}

describe('vision body caps', () => {
  test('an endless 200 stream gives incompatible / response body too large and is cancelled', async () => {
    const state = { cancelled: false, pulled: 0 };
    const res = new Response(endless(state), { status: 200 });
    const r = await extractFills(IMG, CFG, (async () => res) as any);
    expect(r).toEqual({ ok: false, reason: 'incompatible', detail: 'response body too large' });
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThan(40);
  });

  test('a 1 MB error body still gives a detail of at most 200 chars', async () => {
    const res = new Response('e'.repeat(1_000_000), { status: 500 });
    const r = await extractFills(IMG, CFG, (async () => res) as any);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('http');
      expect(r.detail.startsWith('http 500: ')).toBe(true);
      expect([...r.detail.slice('http 500: '.length)].length).toBeLessThanOrEqual(200);
    }
  });

  test('an endless error stream is cancelled after about 64 KB and still gives a short detail', async () => {
    const state = { cancelled: false, pulled: 0 };
    const res = new Response(endless(state), { status: 500 });
    const r = await extractFills(IMG, CFG, (async () => res) as any);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe('http');
      expect(r.detail.startsWith('http 500: xxx')).toBe(true);
      expect([...r.detail.slice('http 500: '.length)].length).toBeLessThanOrEqual(200);
    }
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThanOrEqual(4);
  });

  test('an oversized content-length reads nothing', async () => {
    const state = { cancelled: false, pulled: 0 };
    const res = new Response(endless(state), { status: 200, headers: { 'content-length': '5000000' } });
    const r = await extractFills(IMG, CFG, (async () => res) as any);
    expect(r).toEqual({ ok: false, reason: 'incompatible', detail: 'response body too large' });
    expect(state.pulled).toBeLessThanOrEqual(1); // a stream's start primes one chunk; the read takes none
    expect(state.cancelled).toBe(true);
  });

  test('a real 200 body that is not json keeps response body not json', async () => {
    const res = new Response('<html>', { status: 200 });
    const r = await extractFills(IMG, CFG, (async () => res) as any);
    expect(r).toEqual({ ok: false, reason: 'incompatible', detail: 'response body not json' });
  });

  test('a fake without body still works', async () => {
    const content = '{"fills":[{"side":"buy","ticker":"TSLA","shares":"1","price":"2.5"}]}';
    const ok = { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
    const r = await extractFills(IMG, CFG, (async () => ok) as any);
    expect(r.ok).toBe(true);
    const bad = { ok: false, status: 502, text: async () => 'bad gateway' };
    const r2 = await extractFills(IMG, CFG, (async () => bad) as any);
    expect(r2).toEqual({ ok: false, reason: 'http', detail: 'http 502: bad gateway' });
  });
});
