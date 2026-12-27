import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { extractFills, MPOP_FILL_EXTRACTION_PROMPT, promptVersion } from '@st/ingest';

const CFG = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };
const IMG = [{ base64: 'AAA', mime: 'image/png' }];
const ABSENT = Symbol('absent');
const FILL = { side: 'buy', ticker: 'SOXL', shares: '1', price: '43.2500' };

function reply(body: unknown) {
  return (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(body) } }] }) })) as unknown as typeof fetch;
}

async function shownOf(answer: unknown) {
  const r = await extractFills(IMG, CFG, reply(answer === ABSENT ? { fills: [FILL] } : { fills: [FILL], accountShown: answer }));
  if (!r.ok) throw new Error(`extract failed: ${r.reason}`);
  return r.accountShown;
}

describe('the account answer of the read', () => {
  test('accountShown is true or false as the reply gives it', async () => {
    expect(await shownOf(true)).toBe(true);
    expect(await shownOf(false)).toBe(false);
  });

  test('accountShown is null when the reply gave no boolean (absent, null, a string, a number, a list), never a guess', async () => {
    for (const a of [ABSENT, null, 'true', 'false', 1, 0, [], {}]) expect(await shownOf(a)).toBeNull();
  });

  test('an empty read keeps its answer so the screenshot can still be masked', async () => {
    expect(await extractFills(IMG, CFG, reply({ fills: [], accountShown: true }))).toEqual({ ok: false, reason: 'empty', detail: 'no valid fills', accountShown: true, refused: 0 });
    expect(await extractFills(IMG, CFG, reply({ fills: [], accountShown: false }))).toEqual({ ok: false, reason: 'empty', detail: 'no valid fills', accountShown: false, refused: 0 });
    expect(await extractFills(IMG, CFG, reply({ fills: [] }))).toEqual({ ok: false, reason: 'empty', detail: 'no valid fills', accountShown: null, refused: 0 });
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
