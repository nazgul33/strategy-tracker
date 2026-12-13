import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { extractFills, MASK_MARGIN, MPOP_FILL_EXTRACTION_PROMPT, promptVersion } from '@st/ingest';

const CFG = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };
const IMG = [{ base64: 'AAA', mime: 'image/png' }];
const ABSENT = Symbol('absent');
const FILL = { side: 'buy', ticker: 'SOXL', shares: '1', price: '43.2500' };

function reply(body: unknown) {
  return (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(body) } }] }) })) as unknown as typeof fetch;
}

async function privateOf(priv: unknown) {
  const r = await extractFills(IMG, CFG, reply(priv === ABSENT ? { fills: [FILL] } : { fills: [FILL], private: priv }));
  if (!r.ok) throw new Error(`extract failed: ${r.reason}`);
  return r.private;
}

describe('the private part of the read', () => {
  test('extractFills returns private boxes and drops invalid ones', async () => {
    const got = await privateOf([
      { what: 'account number', text: '123-45-678', box: [10, 140, 600, 165] },
      { what: 'holder name', box: [0, 170, 1000, 190] },
      { what: 'balance', box: [0, 200, 1000, 220] },
      { what: 'account number', box: [0, 300, 1000] },
      { what: 'account number', box: [0, 300, 1000, 310, 5] },
      { what: 'account number', box: ['0', 300, 1000, 310] },
      { what: 'account number', box: [0, NaN, 1000, 430] },
      { what: 'account number' },
      'junk',
      null,
    ]);
    expect(got).toEqual([
      { what: 'account number', box: [10, 140, 600, 165] },
      { what: 'holder name', box: [0, 170, 1000, 190] },
    ]);
  });

  test('an inverted box is swapped, a one-line box is kept, and none is dropped for its shape', async () => {
    expect(await privateOf([
      { what: 'account number', box: [700, 450, 100, 430] },
      { what: 'holder name', box: [0, 400, 1000, 400] },
    ])).toEqual([
      { what: 'account number', box: [100, 430, 700, 450] },
      { what: 'holder name', box: [0, 400, 1000, 400] },
    ]);
  });

  test('a box that overshoots the 0-1000 frame is clamped, so a slightly wrong read still hides the row', async () => {
    expect(await privateOf([{ what: 'account number', box: [-5, -3, 1004, 40] }])).toEqual([{ what: 'account number', box: [0, 0, 1000, 40] }]);
    expect(await privateOf([{ what: 'account number', box: [0, 1100, 1000, 1200] }])).toEqual([{ what: 'account number', box: [0, 1000, 1000, 1000] }]);
  });

  test('private is null when the reply gave no list, [] when it gave an empty one, and the text never reaches the result', async () => {
    for (const p of [ABSENT, null, {}, 'x', 5]) expect(await privateOf(p)).toBeNull();
    expect(await privateOf([])).toEqual([]);
    expect(await privateOf(['junk', null])).toEqual([]);
    expect(JSON.stringify(await privateOf([{ what: 'account number', text: '123-45-678', box: [0, 1, 2, 3] }]))).not.toContain('123');
  });

  test('an empty read keeps its private answer so the screenshot can still be masked', async () => {
    const r = await extractFills(IMG, CFG, reply({ fills: [], private: [{ what: 'account number', box: [0, 140, 1000, 165] }] }));
    expect(r).toEqual({ ok: false, reason: 'empty', detail: 'no valid fills', private: [{ what: 'account number', box: [0, 140, 1000, 165] }], refused: 0 });
    expect(await extractFills(IMG, CFG, reply({ fills: [], private: [] }))).toEqual({ ok: false, reason: 'empty', detail: 'no valid fills', private: [], refused: 0 });
    expect(await extractFills(IMG, CFG, reply({ fills: [] }))).toEqual({ ok: false, reason: 'empty', detail: 'no valid fills', private: null, refused: 0 });
  });

  test('the prompt asks for the private part and keeps the fills part', () => {
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('"private"');
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('account number');
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('holder name');
    expect(MPOP_FILL_EXTRACTION_PROMPT).toMatch(/0 to 1000/);
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('Output ONE fill per table row that has 체결수량 > 0');
  });

  test('the prompt shows no example box, so a model cannot copy one', () => {
    expect(MPOP_FILL_EXTRACTION_PROMPT).not.toMatch(/"box":\s*\[\s*\d/);
    expect(MPOP_FILL_EXTRACTION_PROMPT).not.toMatch(/\d+%/);
  });

  test('the line for an image that is not a table also asks for the private entries', () => {
    const line = MPOP_FILL_EXTRACTION_PROMPT.split('\n').find((l) => l.startsWith('If the image is not an execution-history table'))!;
    expect(line).toContain('"private"');
  });

  test('MASK_MARGIN is 1% of the 0-1000 frame', () => {
    expect(MASK_MARGIN).toBe(10);
  });
});

describe('promptVersion', () => {
  test('promptVersion is 12 hex and stable', () => {
    expect(promptVersion()).toMatch(/^[0-9a-f]{12}$/);
    expect(promptVersion()).toBe(promptVersion());
    expect(promptVersion()).toBe(createHash('sha256').update(MPOP_FILL_EXTRACTION_PROMPT).digest('hex').slice(0, 12));
  });

  test('the Today line does not change it, the prompt text sent does carry it', async () => {
    let sent = '';
    const spy = (async (_u: unknown, init: RequestInit) => {
      sent = JSON.parse(String(init.body)).messages[0].content[0].text;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"fills":[]}' } }] }) };
    }) as unknown as typeof fetch;
    await extractFills(IMG, { ...CFG, today: '2026-11-23' }, spy);
    expect(sent.startsWith(MPOP_FILL_EXTRACTION_PROMPT)).toBe(true);
    expect(createHash('sha256').update(sent.slice(0, sent.indexOf('\nToday is'))).digest('hex').slice(0, 12)).toBe(promptVersion());
  });
});
