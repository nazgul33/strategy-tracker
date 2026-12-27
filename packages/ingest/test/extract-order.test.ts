import { describe, expect, test } from 'bun:test';
import { extractFills, MPOP_FILL_EXTRACTION_PROMPT } from '@st/ingest';

function fakeFetch(responses: any[]) {
  const fn: any = async () => responses.shift();
  return fn;
}

function okJson(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] }),
  };
}

const CFG = { baseUrl: 'http://x', apiKey: 'k', model: 'm', maxTokens: 1024 };

async function fillsOf(entries: any[], cfg: typeof CFG & { today?: string } = CFG) {
  const f = fakeFetch([okJson(JSON.stringify({ fills: entries }))]);
  const r = await extractFills([{ base64: 'AAA', mime: 'image/png' }], cfg, f);
  if (!r.ok) throw new Error(`extract failed: ${r.reason}`);
  return r.fills;
}

const SELL = { side: '매도', ticker: 'SOXL', shares: '1', price: '43.2500', date: '2026-11-23' };
const EXPECTED_SELL = { side: 'sell' as const, ticker: 'SOXL', shares: 1, price: '43.2500', date: '2026-11-23' };

const BUY = { side: '매수', ticker: 'SOXL', shares: '1', price: '43.2500' };

describe('extract shares, price and fee typing', () => {
  test('a number is read as a number, a string with separators too', async () => {
    const fills = await fillsOf([{ ...BUY, shares: 1268, price: 46976.8042, fee: 1.5 }, { ...BUY, shares: '1,268', price: '46,976.8042', fee: '1,234.56' }]);
    expect(fills).toEqual([
      { side: 'buy', ticker: 'SOXL', shares: 1268, price: '46976.8042', fee: '1.5' },
      { side: 'buy', ticker: 'SOXL', shares: 1268, price: '46976.8042', fee: '1234.56' },
    ]);
  });

  test('a fill is dropped when its shares are not digits only, or its shares, price or fee are neither a string nor a number', async () => {
    const bad = [
      ...[true, [5], ['5'], {}, null, '0x10', '1e3', '1E3', '+5', '-5', '5.0', '5.5', '', ' ', ' 5', '5 ', '0b11', 'Infinity', 'NaN'].map((shares) => ({ shares })),
      ...[[43.25], ['43.25'], {}, true, null].map((price) => ({ price })),
      ...[[1], ['1.00'], {}, true].map((fee) => ({ fee })),
    ];
    const fills = await fillsOf([...bad.map((b) => ({ ...BUY, ...b })), { ...BUY, ticker: 'KEEP' }]);
    expect(fills).toEqual([{ side: 'buy', ticker: 'KEEP', shares: 1, price: '43.2500' }]);
  });

  test('a null or missing fee keeps the fill, without a fee', async () => {
    const fills = await fillsOf([{ ...BUY, ticker: 'NULLFEE', fee: null }, { ...BUY, ticker: 'NOFEE' }]);
    expect(fills).toEqual([
      { side: 'buy', ticker: 'NULLFEE', shares: 1, price: '43.2500' },
      { side: 'buy', ticker: 'NOFEE', shares: 1, price: '43.2500' },
    ]);
  });
});

describe('extract order columns', () => {
  test('a filled stop-market row (IMG_2141) and a filled limit sell (IMG_2112)', async () => {
    const fills = await fillsOf([
      { ...SELL, orderType: '매도/STOP(시장가)', orderPrice: '0.0000', orderedShares: '1' },
      { ...SELL, shares: '44', price: '64.0700', orderType: '매도/보통(지정가)', orderPrice: '64.0700', orderedShares: '44' },
    ]);
    expect(fills).toEqual([
      { side: 'sell', ticker: 'SOXL', shares: 1, price: '43.2500', date: '2026-11-23', orderType: '매도/STOP(시장가)', orderPrice: '0.0000', orderedShares: 1 },
      { side: 'sell', ticker: 'SOXL', shares: 44, price: '64.0700', date: '2026-11-23', orderType: '매도/보통(지정가)', orderPrice: '64.0700', orderedShares: 44 },
    ]);
  });

  test('a date-range row carries the bare order type, a row with no order columns has no order keys', async () => {
    const fills = await fillsOf([{ ...SELL, orderType: '매도' }, SELL]);
    expect(fills).toStrictEqual([{ ...EXPECTED_SELL, orderType: '매도' }, EXPECTED_SELL]);
  });

  test('order values are read: thousands separators, numbers, the largest accepted, a trimmed type and an order time', async () => {
    const cases: [Record<string, unknown>, Record<string, unknown>][] = [
      [{ orderType: '매도/보통(지정가)', orderPrice: '1,234.5000', orderedShares: '1,268' }, { orderType: '매도/보통(지정가)', orderPrice: '1234.5000', orderedShares: 1268 }],
      [{ orderPrice: 64.07, orderedShares: 44 }, { orderPrice: '64.07', orderedShares: 44 }],
      [{ orderedShares: '1000000000', orderPrice: '999999999.9999' }, { orderPrice: '999999999.9999', orderedShares: 1_000_000_000 }],
      [{ orderType: '  매도/LOC  ' }, { orderType: '매도/LOC' }],
      [{ orderTime: '22:00:25' }, { orderTime: '22:00:25' }],
    ];
    const fills = await fillsOf(cases.map(([over]) => ({ ...SELL, ...over })));
    expect(fills).toEqual(cases.map(([, read]) => ({ ...EXPECTED_SELL, ...read })));
  });

  test('junk, out-of-range or mistyped order values are dropped, the fill stays', async () => {
    const bad = [
      { orderType: 'x'.repeat(40), orderPrice: 'abc', orderedShares: '0' },
      { orderType: '  ', orderPrice: '-1', orderedShares: '1.5' },
      { orderedShares: '12345678901', orderPrice: '1234567890.00' },
      { orderedShares: true, orderPrice: true },
      { orderedShares: [5], orderPrice: ['5.00'] },
      ...['24:00:00', '2:00:25', '22:00', '2026-11-23', '22:00:25 KST', 2200, true, ['22:00:25']].map((orderTime) => ({ orderTime })),
    ];
    const fills = await fillsOf(bad.map((over) => ({ ...SELL, ...over })));
    expect(fills).toStrictEqual(bad.map(() => EXPECTED_SELL));
  });

  test('the prompt names 매매일 as the multi-day trade date, 결제일 as the settlement date to never output, and 일자 for the single-day view', () => {
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('매매일 over 결제일');
    expect(MPOP_FILL_EXTRACTION_PROMPT).toMatch(/use the row's TRADE date, the 매매일 \(체결일 \/ 주문일 \/ "Trade Date"\)/);
    expect(MPOP_FILL_EXTRACTION_PROMPT).toMatch(/NEVER output the SETTLEMENT date, the 결제일 \(정산일 \/ "Settlement Date"\)/);
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('일자 (date) field in the top filter bar');
  });
});
