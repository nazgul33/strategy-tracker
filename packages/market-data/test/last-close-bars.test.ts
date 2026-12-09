import { describe, expect, it } from 'bun:test';
import { fetchLastClose } from '@st/market-data';

// 14:30Z of 2026-11-20, 23, 24, 25, 27, 30, 12-01, 02, 03, 04 (Thanksgiving 11-26 absent): all 09:30 New York.
const DAYS = ['2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
const at = (d: string) => Math.floor(Date.parse(`${d}T14:30:00Z`) / 1000);

function body(over: { ts?: number[]; close?: (number | null)[]; high?: (number | null)[] } = {}): any {
  const ts = DAYS.map(at);
  const close: (number | null)[] = DAYS.map((_, i) => 100 + i);
  const high: (number | null)[] = close.map((c) => (c ?? 0) + 1);
  close[7] = null; // 12-02: no close
  high[2] = null; // 11-24: no high
  // A second bar of 12-04, later in the day, with another close.
  ts.push(Math.floor(Date.parse('2026-12-04T20:59:00Z') / 1000));
  close.push(199.99);
  high.push(200.5);
  return { chart: { result: [{ timestamp: over.ts ?? ts, indicators: { quote: [{ close: over.close ?? close, high: over.high ?? high }] } }], error: null } };
}

function stub(b: unknown): typeof fetch {
  return (() => Promise.resolve(new Response(JSON.stringify(b)))) as any;
}

describe('fetchLastClose bars', () => {
  it('bars: every bar with a close, ascending by New York date, its high or null, a null close skipped', async () => {
    const r = await fetchLastClose('X', stub(body()));
    expect(r.bars.map((b) => b.date)).toEqual(DAYS.filter((d) => d !== '2026-12-02'));
    expect(r.bars).toHaveLength(9);
    expect(r.bars[2]!.date).toBe('2026-11-24');
    expect(r.bars[2]!.high).toBeNull();
    expect(r.bars[0]).toEqual({ date: '2026-11-20', close: 1_000_000n, high: 1_010_000n });
  });

  it("a date answered twice is one bar, the later one; the newest close and high are that bar's", async () => {
    const r = await fetchLastClose('X', stub(body()));
    expect(r.bars.at(-1)).toEqual({ date: '2026-12-04', close: 1_999_900n, high: 2_005_000n });
    expect(r.date).toBe('2026-12-04');
    expect(r.close).toBe(1_999_900n);
    expect(r.high).toBe(2_005_000n);
  });

  it('a body whose bars come out of order answers them ascending', async () => {
    const ts = DAYS.map(at);
    const close = DAYS.map((_, i) => 100 + i);
    const high = close.map((c) => c + 1);
    const order = [3, 0, 2, 1];
    const r = await fetchLastClose('X', stub(body({ ts: order.map((i) => ts[i]!), close: order.map((i) => close[i]!), high: order.map((i) => high[i]!) })));
    expect(r.bars.map((b) => b.date)).toEqual(['2026-11-20', '2026-11-23', '2026-11-24', '2026-11-25']);
    expect(r.bars.at(-1)).toEqual({ date: '2026-11-25', close: 1_030_000n, high: 1_040_000n });
    expect(r.date).toBe('2026-11-25');
  });
});
