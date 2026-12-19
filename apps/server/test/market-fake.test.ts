import { describe, expect, test } from 'bun:test';
import { fakeTarget, installMarketFake, marketFakeFetch } from '../src/wire/market-fake';

const BASE = 'http://host.docker.internal:8790';
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/STGA?range=10d&interval=1d&events=splits';

describe('market fake redirect', () => {
  test('fakeTarget maps the two market hosts and keeps path and query', () => {
    expect(fakeTarget(YAHOO, BASE)).toBe(
      'http://host.docker.internal:8790/yahoo/v8/finance/chart/STGA?range=10d&interval=1d&events=splits',
    );
    expect(fakeTarget('https://api.nasdaq.com/api/calendar/splits?date=2026-12-01', BASE)).toBe(
      'http://host.docker.internal:8790/nasdaq/api/calendar/splits?date=2026-12-01',
    );
  });

  test('fakeTarget leaves every other address', () => {
    for (const url of [
      'https://api.telegram.org/bot1:x/sendMessage',
      'https://howmanytradingdays.com/api',
      'https://vision.example/v1/chat/completions',
      'https://query2.finance.yahoo.com/v8/finance/chart/X',
      'http://query1.finance.yahoo.com/v8/finance/chart/X',
    ]) {
      expect(fakeTarget(url, BASE)).toBeNull();
    }
  });

  test('marketFakeFetch rewrites a string URL and passes init through', async () => {
    const seen: { input: unknown; init: unknown }[] = [];
    const original = (async (input: unknown, init?: unknown) => {
      seen.push({ input, init });
      return new Response('ok');
    }) as unknown as typeof fetch;
    const init = { method: 'POST', headers: { 'sec-fetch-mode': 'cors' }, body: 'x' };
    await marketFakeFetch(BASE, original)(YAHOO, init);
    expect(seen[0]!.input).toBe(
      'http://host.docker.internal:8790/yahoo/v8/finance/chart/STGA?range=10d&interval=1d&events=splits',
    );
    expect(seen[0]!.init).toBe(init);
  });

  test('marketFakeFetch rewrites a Request and keeps method, headers and body', async () => {
    const seen: unknown[] = [];
    const original = (async (input: unknown) => {
      seen.push(input);
      return new Response('ok');
    }) as unknown as typeof fetch;
    const req = new Request(YAHOO, { method: 'POST', headers: { 'sec-fetch-mode': 'cors' }, body: 'x' });
    await marketFakeFetch(BASE, original)(req);
    const got = seen[0] as Request;
    expect(got.url).toBe(
      'http://host.docker.internal:8790/yahoo/v8/finance/chart/STGA?range=10d&interval=1d&events=splits',
    );
    expect(got.method).toBe('POST');
    expect(got.headers.get('sec-fetch-mode')).toBe('cors');
    expect(await got.text()).toBe('x');
  });

  test('marketFakeFetch passes other requests unchanged', async () => {
    const seen: { input: unknown; init: unknown }[] = [];
    const original = (async (input: unknown, init?: unknown) => {
      seen.push({ input, init });
      return new Response('ok');
    }) as unknown as typeof fetch;
    const init = { method: 'GET' };
    const url = 'https://api.telegram.org/bot1:x/sendMessage';
    await marketFakeFetch(BASE, original)(url, init);
    expect(seen[0]!.input).toBe(url);
    expect(seen[0]!.init).toBe(init);
  });

  test('a base with a trailing slash makes no double slash', async () => {
    const seen: unknown[] = [];
    const original = (async (input: unknown) => {
      seen.push(input);
      return new Response('ok');
    }) as unknown as typeof fetch;
    await marketFakeFetch('http://x:8790/', original)('https://query1.finance.yahoo.com/v8/finance/chart/A');
    expect(seen[0]).toBe('http://x:8790/yahoo/v8/finance/chart/A');
  });

  test('installMarketFake(null) leaves the global fetch', () => {
    const before = globalThis.fetch;
    installMarketFake(null);
    expect(globalThis.fetch).toBe(before);
  });

  test('installMarketFake(url) replaces the global fetch and logs one line', () => {
    const before = globalThis.fetch;
    const lines: string[] = [];
    try {
      installMarketFake(BASE, (l) => lines.push(l));
      expect(globalThis.fetch).not.toBe(before);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(BASE);
    } finally {
      globalThis.fetch = before;
    }
  });
});
