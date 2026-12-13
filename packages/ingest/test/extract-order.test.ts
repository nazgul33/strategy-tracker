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

  test('a fill whose shares, price or fee is neither a string nor a number is dropped', async () => {
    const bad = [
      { shares: true }, { shares: [5] }, { shares: ['5'] }, { shares: {} }, { shares: null },
      { price: [43.25] }, { price: ['43.25'] }, { price: {} }, { price: true }, { price: null },
      { fee: [1] }, { fee: ['1.00'] }, { fee: {} }, { fee: true },
    ];
    const good = { ...BUY, ticker: 'KEEP' };
    const fills = await fillsOf([...bad.map((b) => ({ ...BUY, ...b })), good]);
    expect(fills).toEqual([{ side: 'buy', ticker: 'KEEP', shares: 1, price: '43.2500' }]);
  });

  test('a null or missing fee keeps the fill, without a fee', async () => {
    const fills = await fillsOf([{ ...BUY, ticker: 'NULLFEE', fee: null }, { ...BUY, ticker: 'NOFEE' }]);
    expect(fills).toEqual([
      { side: 'buy', ticker: 'NULLFEE', shares: 1, price: '43.2500' },
      { side: 'buy', ticker: 'NOFEE', shares: 1, price: '43.2500' },
    ]);
  });

  test('shares are digits only: hex, exponent, sign, fraction and blank strings are dropped, thousands commas read', async () => {
    const bad = ['0x10', '1e3', '1E3', '+5', '-5', '5.0', '5.5', '', ' ', ' 5', '5 ', '0b11', 'Infinity', 'NaN'];
    const fills = await fillsOf([...bad.map((shares) => ({ ...BUY, shares })), { ...BUY, ticker: 'KEEP', shares: '1,268' }, { ...BUY, ticker: 'NUM', shares: 7 }]);
    expect(fills).toEqual([
      { side: 'buy', ticker: 'KEEP', shares: 1268, price: '43.2500' },
      { side: 'buy', ticker: 'NUM', shares: 7, price: '43.2500' },
    ]);
  });

  test('shares and price above their bounds are dropped', async () => {
    const fills = await fillsOf([
      { ...BUY, shares: '1000000001' },
      { ...BUY, price: '1234567890.00' },
      { ...BUY, ticker: 'EDGE', shares: '1000000000', price: '999999999.9999' },
    ]);
    expect(fills).toEqual([{ side: 'buy', ticker: 'EDGE', shares: 1_000_000_000, price: '999999999.9999' }]);
  });
});

describe('extract order columns', () => {
  test('a filled stop-market row (IMG_2141)', async () => {
    const fills = await fillsOf([{ ...SELL, orderType: '매도/STOP(시장가)', orderPrice: '0.0000', orderedShares: '1' }]);
    expect(fills).toEqual([
      { side: 'sell', ticker: 'SOXL', shares: 1, price: '43.2500', date: '2026-11-23', orderType: '매도/STOP(시장가)', orderPrice: '0.0000', orderedShares: 1 },
    ]);
  });

  test('a filled limit sell (IMG_2112)', async () => {
    const fills = await fillsOf([{ ...SELL, shares: '44', price: '64.0700', orderType: '매도/보통(지정가)', orderPrice: '64.0700', orderedShares: '44' }]);
    expect(fills).toEqual([
      { side: 'sell', ticker: 'SOXL', shares: 44, price: '64.0700', date: '2026-11-23', orderType: '매도/보통(지정가)', orderPrice: '64.0700', orderedShares: 44 },
    ]);
  });

  test('an amended sell (IMG_2103)', async () => {
    const fills = await fillsOf([{ ...SELL, shares: '270', price: '65.5300', orderType: '정정(매도)', orderPrice: '65.0000', orderedShares: '270' }]);
    expect(fills).toEqual([
      { side: 'sell', ticker: 'SOXL', shares: 270, price: '65.5300', date: '2026-11-23', orderType: '정정(매도)', orderPrice: '65.0000', orderedShares: 270 },
    ]);
  });

  test('a date-range row carries the bare order type and nothing else', async () => {
    const [fill] = await fillsOf([{ ...SELL, orderType: '매도' }]);
    expect(fill).toEqual({ side: 'sell', ticker: 'SOXL', shares: 1, price: '43.2500', date: '2026-11-23', orderType: '매도' });
    expect('orderPrice' in fill).toBe(false);
    expect('orderedShares' in fill).toBe(false);
  });

  test('a row with no order columns at all has no order keys', async () => {
    const [fill] = await fillsOf([SELL]);
    expect(fill).toEqual({ side: 'sell', ticker: 'SOXL', shares: 1, price: '43.2500', date: '2026-11-23' });
  });

  test('thousands separators', async () => {
    const fills = await fillsOf([{ ...SELL, orderType: '매도/보통(지정가)', orderPrice: '1,234.5000', orderedShares: '1,268' }]);
    expect(fills).toEqual([{ ...EXPECTED_SELL, orderType: '매도/보통(지정가)', orderPrice: '1234.5000', orderedShares: 1268 }]);
  });

  test('a numeric order price and count', async () => {
    const fills = await fillsOf([{ ...SELL, orderPrice: 64.07, orderedShares: 44 }]);
    expect(fills).toEqual([{ ...EXPECTED_SELL, orderPrice: '64.07', orderedShares: 44 }]);
  });

  test('junk order values are dropped, the fill stays', async () => {
    const fills = await fillsOf([
      { ...SELL, orderType: 'x'.repeat(40), orderPrice: 'abc', orderedShares: '0' },
      { ...SELL, orderType: '  ', orderPrice: '-1', orderedShares: '1.5' },
    ]);
    expect(fills).toHaveLength(2);
    for (const fill of fills) {
      expect('orderType' in fill).toBe(false);
      expect('orderPrice' in fill).toBe(false);
      expect('orderedShares' in fill).toBe(false);
    }
  });

  test('out-of-range or mistyped order values are dropped, the fill stays', async () => {
    const fills = await fillsOf([
      { ...SELL, orderedShares: '12345678901', orderPrice: '1234567890.00' },
      { ...SELL, orderedShares: true, orderPrice: true },
      { ...SELL, orderedShares: [5], orderPrice: ['5.00'] },
    ]);
    expect(fills).toHaveLength(3);
    for (const fill of fills) {
      expect('orderPrice' in fill).toBe(false);
      expect('orderedShares' in fill).toBe(false);
    }
  });

  test('the largest accepted order values are kept', async () => {
    const fills = await fillsOf([{ ...SELL, orderedShares: '1000000000', orderPrice: '999999999.9999' }]);
    expect(fills).toEqual([{ ...EXPECTED_SELL, orderPrice: '999999999.9999', orderedShares: 1_000_000_000 }]);
  });

  test('the order type is trimmed', async () => {
    const fills = await fillsOf([{ ...SELL, orderType: '  매도/LOC  ' }]);
    expect(fills).toEqual([{ ...EXPECTED_SELL, orderType: '매도/LOC' }]);
  });

  test('a date after today is kept', async () => {
    const fills = await fillsOf([{ ...SELL, date: '2026-11-20' }], { ...CFG, today: '2026-11-12' });
    expect(fills).toEqual([{ ...EXPECTED_SELL, date: '2026-11-20' }]);
  });

  test('orderTime "22:00:25" is kept', async () => {
    const fills = await fillsOf([{ ...SELL, orderTime: '22:00:25' }]);
    expect(fills).toEqual([{ ...EXPECTED_SELL, orderTime: '22:00:25' }]);
  });

  test('a malformed order time is dropped, the fill stays', async () => {
    const fills = await fillsOf(['24:00:00', '2:00:25', '22:00', '2026-11-23', '22:00:25 KST', 2200, true, ['22:00:25']].map((orderTime) => ({ ...SELL, orderTime })));
    expect(fills).toHaveLength(8);
    for (const fill of fills) expect('orderTime' in fill).toBe(false);
  });

  test('a row without an order time has no orderTime key', async () => {
    const [fill] = await fillsOf([SELL]);
    expect('orderTime' in fill).toBe(false);
  });

  test('the prompt names the 주문시간 column as orderTime', () => {
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('orderTime');
    expect(MPOP_FILL_EXTRACTION_PROMPT).toMatch(/orderTime[^\n]*주문시간/);
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('"orderTime":"22:00:25"');
  });

  test('the prompt names 매매일 as the multi-day trade date, 결제일 as the settlement date to never output, and 일자 for the single-day view', () => {
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('매매일 over 결제일');
    expect(MPOP_FILL_EXTRACTION_PROMPT).toMatch(/use the row's TRADE date, the 매매일 \(체결일 \/ 주문일 \/ "Trade Date"\)/);
    expect(MPOP_FILL_EXTRACTION_PROMPT).toMatch(/NEVER output the SETTLEMENT date, the 결제일 \(정산일 \/ "Settlement Date"\)/);
    expect(MPOP_FILL_EXTRACTION_PROMPT).toContain('일자 (date) field in the top filter bar');
  });

  test('the prompt asks for the order columns', () => {
    for (const s of ['orderType', 'orderPrice', 'orderedShares', '매도/STOP(시장가)', '정정(매도)', 'NEVER 주문단가']) {
      expect(MPOP_FILL_EXTRACTION_PROMPT).toContain(s);
    }
  });
});
