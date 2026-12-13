import { describe, expect, test } from 'bun:test';
import { extractFills } from '@st/ingest';

const CFG = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 100 };
const IMG = [{ base64: 'AAA', mime: 'image/png' }];
const GOOD = { side: 'buy', ticker: 'SOXL', shares: '1', price: '43.2500' };
const reply = (body: unknown) =>
  (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(body) } }] }) })) as unknown as typeof fetch;

describe('rows the model returned and validation refused', () => {
  test('an ok read counts the rows it dropped', async () => {
    const r = await extractFills(IMG, CFG, reply({ fills: [GOOD, { ...GOOD, price: '0' }, { ...GOOD, side: 'hold' }, 'junk', { ...GOOD, shares: '2.5' }] }));
    expect(r.ok && r.fills.length).toBe(1);
    expect(r.ok && r.refused).toBe(4);
  });

  test('an empty read counts them too: all refused is not the same as none returned', async () => {
    const all = await extractFills(IMG, CFG, reply({ fills: [{ ...GOOD, price: '0' }, { ...GOOD, price: 'x' }] }));
    expect(all).toMatchObject({ ok: false, reason: 'empty', refused: 2 });
    const none = await extractFills(IMG, CFG, reply({ fills: [] }));
    expect(none).toMatchObject({ ok: false, reason: 'empty', refused: 0 });
  });

  test('a read with nothing refused says 0', async () => {
    const r = await extractFills(IMG, CFG, reply({ fills: [GOOD] }));
    expect(r.ok && r.refused).toBe(0);
  });
});
