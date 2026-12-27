import { describe, expect, test } from 'bun:test';
import { extractFills, validateFill } from '@st/ingest';

function fakeFetch(responses: any[]) {
  const calls: any[] = [];
  const fn: any = async (url: any, init: any) => {
    calls.push({ url, init });
    const r = responses.shift();
    return r;
  };
  (fn as any).calls = calls;
  return fn;
}

function okJson(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] }),
  };
}

const CFG = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };

describe('extract', () => {
  test('a) prose-wrapped JSON', async () => {
    const content = "Here are the fills:\n```json\n{\"fills\":[{\"side\":\"매수\",\"ticker\":\"TSLA\",\"shares\":\"120\",\"price\":\"340.22\",\"fee\":\"1.23\"},{\"side\":\"매도\",\"ticker\":\"TSLA\",\"shares\":\"2\",\"price\":\"341.13\",\"fee\":\"0.05\"}]}\n```";
    const f = fakeFetch([okJson(content)]);
    const cfg = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };
    const r = await extractFills([{ base64: 'AAA', mime: 'image/png' }], cfg, f);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.fills[0]).toEqual({ side: 'buy', ticker: 'TSLA', shares: 120, price: '340.22', fee: '1.23' });
      expect(r.fills[1]).toEqual({ side: 'sell', ticker: 'TSLA', shares: 2, price: '341.13', fee: '0.05' });
    }
  });

  test('b) unparseable', async () => {
    const f = fakeFetch([okJson("I can't read this")]);
    const cfg = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };
    const r = await extractFills([{ base64: 'AAA', mime: 'image/png' }], cfg, f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('unparseable');
    expect((r as any).fills).toBeUndefined();
  });

  test('the key is sent as a bearer only when one is set', async () => {
    for (const [apiKey, expected] of [['', undefined], ['secret', 'Bearer secret']] as const) {
      const f = fakeFetch([okJson('{"fills":[]}')]);
      await extractFills([{ base64: 'AAA', mime: 'image/png' }], { baseUrl: 'http://x', apiKey, model: 'm', maxTokens: 10 }, f);
      const names = Object.keys(f.calls[0].init.headers).map((k) => k.toLowerCase());
      expect(names.includes('authorization')).toBe(expected !== undefined);
      expect(f.calls[0].init.headers.Authorization).toBe(expected);
    }
  });

  test('e) request assertions', async () => {
    const content = '{"fills":[]}';
    const f = fakeFetch([okJson(content)]);
    const cfg = { baseUrl: 'http://base', apiKey: 'secret', model: 'm', maxTokens: 77 };
    const imgs = [
      { base64: 'PNGDATA', mime: 'image/png' },
      { base64: 'JPGDATA', mime: 'image/jpeg' },
    ];
    await extractFills(imgs, cfg, f);
    const call = f.calls[0];
    expect(call.url).toBe('http://base/chat/completions');
    const headers = call.init.headers;
    expect(headers.Authorization).toBe('Bearer secret');
    const body = JSON.parse(call.init.body);
    expect(body.model).toBe('m');
    expect(body.max_tokens).toBe(77);
    expect(body.response_format).toEqual({ type: 'json_object' });
    const contentParts = body.messages[0].content;
    const textPart = contentParts.find((p: any) => p.type === 'text');
    expect(textPart.text).toContain('mPOP');
    const imgParts = contentParts.filter((p: any) => p.type === 'image_url');
    expect(imgParts.length).toBe(2);
    expect(imgParts[0].image_url.url).toBe('data:image/png;base64,PNGDATA');
    expect(imgParts[1].image_url.url).toBe('data:image/jpeg;base64,JPGDATA');
  });

  test('validateFill takes whole shares 1 to 1,000,000,000, a price above 0 of at most 9 digits, a fee of at most 7, a known side and a ticker', () => {
    const fill = (over: object) => ({ side: 'buy', ticker: 'TSLA', shares: 10, price: '340.22', ...over }) as any;
    const taken = [{}, { fee: '1.2' }, { price: '999999999.9999' }, { price: '0.0001' }, { shares: 1_000_000_000 }, { fee: '9999999.9999' }, { fee: '0' }, { fee: '0.00' }];
    const refused = [
      { shares: 120.5 }, { shares: 0 }, { shares: -1 }, { shares: 1_000_000_001 }, { side: 'x' }, { ticker: '' }, { price: '3e5' }, { price: '1000000000' },
      { price: '0' }, { price: '0.0' }, { price: '0.0000' }, { price: '000' }, { price: '0.00' }, { fee: '10000000' },
    ];
    for (const over of taken) expect([over, validateFill(fill(over))]).toEqual([over, true]);
    for (const over of refused) expect([over, validateFill(fill(over))]).toEqual([over, false]);
  });

  test('h) unexecuted order rows (체결수량 0) are dropped, real fills kept', async () => {
    const content =
      '{"fills":[{"side":"매수","ticker":"SOXL","shares":"0","price":"14.6200"},{"side":"매도","ticker":"GDXU","shares":"21","price":"77.0000"},{"side":"매수","ticker":"SOXL","shares":"","price":"42.8400"}]}';
    const f = fakeFetch([okJson(content)]);
    const r = await extractFills([{ base64: 'AAA', mime: 'image/png' }], CFG, f);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.fills.length).toBe(1);
      expect(r.fills[0]).toEqual({ side: 'sell', ticker: 'GDXU', shares: 21, price: '77.0000' });
    }
  });

  test('a date is kept up to 45 days after today; a malformed, calendar-invalid or farther one is dropped and the fill stays', async () => {
    const datesOf = async (dates: string[], cfg: typeof CFG & { today?: string }) => {
      const f = fakeFetch([okJson(JSON.stringify({ fills: dates.map((date) => ({ side: 'buy', ticker: 'A', shares: '1', price: '1.00', date })) }))]);
      const r = await extractFills([{ base64: 'AAAA', mime: 'image/png' }], cfg, f);
      expect(JSON.parse(f.calls[0].init.body).messages[0].content[0].text.includes(`Today is ${cfg.today}`)).toBe(cfg.today !== undefined);
      return r.ok ? r.fills.map((x, i) => [dates[i], x.date]) : r;
    };
    const cases: [string, string | undefined][] = [
      ['2026-11-14', '2026-11-14'], ['11.14', undefined], ['2025-06-01', undefined], ['2026-11-14T00:00:00', undefined], ['2026-10-01', '2026-10-01'],
      ['2026-12-30', '2026-12-30'], ['2026-12-31', undefined], ['2026-13-45', undefined], ['2026-02-30', undefined],
    ];
    expect(await datesOf(cases.map(([date]) => date), { ...CFG, today: '2026-11-15' })).toEqual(cases);
    // Without today there is no window: only the calendar rules apply.
    expect(await datesOf(['2026-13-45', '2026-02-30'], CFG)).toEqual([['2026-13-45', undefined], ['2026-02-30', undefined]]);
  });

  test('m) exchange-suffixed tickers are normalized ("SOXL.N" -> "SOXL"), dotted tickers survive', async () => {
    const content = '{"fills":[{"side":"매수","ticker":"SOXL.N","shares":"78","price":"58.3200"},{"side":"매도","ticker":"BRK.B","shares":"2","price":"410.00"},{"side":"매수","ticker":"KO.N","shares":"10","price":"70.1000"}]}';
    const f = fakeFetch([okJson(content)]);
    const r = await extractFills([{ base64: 'AAA', mime: 'image/png' }], CFG, f);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.fills.map((x) => x.ticker)).toEqual(['SOXL', 'BRK.B', 'KO']);
    }
  });

  const answer = (body: unknown) => fakeFetch([{ ok: true, status: 200, json: async () => body }]);
  const failedRead = (err: Error) => fakeFetch([{ ok: true, status: 200, json: async () => { throw err; } }]);
  const IMG = [{ base64: 'AAA', mime: 'image/png' }];

  test('a well-formed reply without string content is unparseable, not incompatible', async () => {
    const bodies = [
      { choices: [{ message: { content: null }, finish_reason: 'length' }] },
      { choices: [{ message: { content: null, refusal: 'no' } }] },
      { choices: [{ message: { content: [{ type: 'text', text: '{}' }] } }] },
      { choices: [{ message: {} }] },
      { error: { message: 'x' }, choices: [{ message: { content: null } }] },
    ];
    for (const body of bodies) {
      expect(await extractFills(IMG, CFG, answer(body))).toEqual({ ok: false, reason: 'unparseable', detail: 'no content' });
    }
  });

  test('a 200 answer that is not chat-completions shaped is incompatible', async () => {
    const bodies = [{}, [], 'text', { choices: [] }, { choices: [{}] }, { choices: [{ message: null }] }, { error: {} }, { error: { message: '   ' } }];
    for (const body of bodies) {
      expect(await extractFills(IMG, CFG, answer(body))).toEqual({ ok: false, reason: 'incompatible', detail: 'no content' });
    }
  });

  test('a body read that fails for another reason is an http failure', async () => {
    expect(await extractFills(IMG, CFG, failedRead(new Error('socket connection was closed unexpectedly.'))))
      .toEqual({ ok: false, reason: 'http', detail: 'socket connection was closed unexpectedly.' });
  });

  test('the rows the model returned and validation refused are counted, on a read with fills and on an empty one', async () => {
    const GOOD = { side: 'buy', ticker: 'SOXL', shares: '1', price: '43.2500' };
    const read = (fills: unknown[]) => extractFills(IMG, CFG, fakeFetch([okJson(JSON.stringify({ fills }))]));
    const some = await read([GOOD, { ...GOOD, price: '0' }, { ...GOOD, side: 'hold' }, 'junk', { ...GOOD, shares: '2.5' }]);
    expect(some.ok && [some.fills.length, some.refused]).toEqual([1, 4]);
    const clean = await read([GOOD]);
    expect(clean.ok && clean.refused).toBe(0);
    expect(await read([{ ...GOOD, price: '0' }, { ...GOOD, price: 'x' }])).toMatchObject({ ok: false, reason: 'empty', refused: 2 });
    expect(await read([])).toMatchObject({ ok: false, reason: 'empty', refused: 0 });
  });
});
