// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExplainCode, IbExplainStep } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { IB_EXPLAIN } from '../../testing/ib';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbExplain } = await import('./IbExplain');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const step = (code: IbExplainCode, params: IbExplainStep['params']): IbExplainStep => ({ code, params });

// One step for each of the 19 codes, with the values the engine writes (dollar values and T as text, rates as ppm).
const ALL_STEPS: IbExplainStep[] = [
  step('mode', { kind: 'reverse' }),
  step('reverse-entered', { on: '2026-12-02', reason: 't', day: 3 }),
  step('reverse-exit-test', { lastClose: '31.02', exitAbove: '34.17', t: '39.214', tMax: 39 }),
  step('returned', {}),
  step('t', { shares: 190, avg: '40.20', unit: '568.50', t: '13.436' }),
  step('half', { t: '13.436', half: 20, which: 'first' }),
  step('cash', { cash: '2177.88', unit: '568.50', surplus: '0.00' }),
  step('buy-amount', { source: 'quarter-cash', amount: '544.47', feePpm: 700, net: '544.09' }),
  step('star', { cPpm: 150_000, t: '32.810', n: 40, starPpm: -96_075, avg: '40.20', star: '36.34' }),
  step('star-reverse', { closes: '36.50, 36.10, 35.90, 36.20, 36.00', star: '36.14' }),
  step('ref', { price: '36.00', source: 'last-close', low: '25.20', high: '46.80' }),
  step('row-main', { basis: 'reverse', price: '36.13', shares: 15 }),
  step('row-average', { price: '40.20', shares: 4 }),
  step('ladder', { rows: 12, top: '34.00', bottom: '25.50', floor: '25.20' }),
  step('big-number', { price: '41.40', shares: 17, rows: 3 }),
  step('quarter', { held: 190, shares: 47, price: '36.34' }),
  step('take-profit', { avg: '40.20', pPpm: 150_000, price: '46.23', shares: 143, type: 'loc' }),
  step('reverse-sell', { held: 190, divisor: 20, shares: 9, type: 'moc', price: '' }),
  step('warning', { code: 'no-cash' }),
];

const RAW_CODES = /\b(first-half|second-half|premarket|last-close|provisional-close|quarter-cash|take-profit|reverse-sell|no-cash|forced-minimum|loc|moc|limit)\b/;

describe('IbExplain', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (steps: IbExplainStep[]) => {
    await act(async () => root.render(d(LangProvider, null, d(IbExplain, { steps }))));
  };
  const lines = () => [...container.querySelectorAll('li')].map((li) => li.textContent ?? '');

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-lang');
  });

  it('writes one line per step of the first-half case, each with its numbers', async () => {
    await render(IB_EXPLAIN);
    expect(lines()).toEqual([
      'Mode: First half.',
      'T = shares 8 × average price $60.86 ÷ unit $500.00 = 1.000 (at most the number of splits).',
      'Half: T 1.000 against half the splits (10) puts this day in the first half.',
      'Cash $5,131.20; surplus set aside $0.00.',
      'Buy amount = one unit (pool ÷ splits) = $500.00; divided by (1 + fee rate 0.000%) the orders are sized on $500.00.',
      'Star % = accepted volatility range 20% × (1 − 2 × T 1.000 ÷ 20 splits) = 18%; star price = average $60.86 × (1 + 18%) = $71.81.',
      'Reference price $60.00 (pre-market price); the order price acceptance range is $42.00 to $78.00.',
      'Main row: 3 shares at $71.80 = star price − $0.01.',
      "Average-price row: 5 shares at $60.86, the average price floored to the cent, so the main and average rows together use the day's buy amount.",
      'Ladder: 3 one-share buys from $55.55 down to $45.45; none goes below $42.00 = reference price × (1 − ladder cover).',
      'Quarter sell: 2 shares = a quarter of the 8 held, rounded down, at the star price $71.81.',
      'Take profit: the remaining 6 shares at average $60.86 × (1 + 20%) = $73.04, ceilinged to the cent; order type: Limit order.',
    ]);
  });

  it('renders nothing for no steps', async () => {
    await render([]);
    expect(container.querySelectorAll('li')).toHaveLength(0);
  });

  it.each(['en', 'ko'] as const)('renders every one of the 19 codes in %s with no placeholder, key, code or ppm number left', async (lang) => {
    localStorage.setItem('st-lang', lang);
    await render(ALL_STEPS);
    const out = lines();
    expect(out).toHaveLength(19);
    for (const text of out) {
      expect(text).not.toBe('');
      expect(text).not.toMatch(/[{}]/);
      expect(text).not.toMatch(/ib\.(explain|word|basis|reason|which|budget)/);
      expect(text).not.toMatch(RAW_CODES);
      expect(text).not.toMatch(/\b\d{5,}\b/);
    }
  });

  it('words the codes and percentages inside the sentences', async () => {
    await render(ALL_STEPS);
    const [mode, entered, exitTest, returned, , half, , buy, star, starReverse, ref, main, , , big, , tp, reverseSell, warning] = lines();
    expect(mode).toBe('Mode: Reverse mode.');
    expect(entered).toBe('Reverse mode, day 3: entered on 2026-12-02 because T went above the number of splits − 1.');
    expect(exitTest).toContain('$31.02');
    expect(exitTest).toContain('$34.17');
    expect(exitTest).toContain('39.214');
    expect(returned).toContain('came back from reverse mode');
    expect(returned).toContain('only T above the number of splits − 1');
    expect(half).toContain('first half');
    expect(buy).toContain('a quarter of the cash (reverse mode)');
    expect(buy).toContain('fee rate 0.070%');
    expect(star).toContain('= -9.61%');
    expect(star).toContain('(1 − 9.61%)');
    expect(starReverse).toBe('Star price = mean of the last closes (up to five): $36.50, $36.10, $35.90, $36.20, $36.00 = $36.14.');
    expect(ref).toContain('(last close)');
    expect(main).toContain('five-day star price − $0.01');
    expect(big).toBe('Big number: the 3 rows above $41.40 were merged into the main row, now 17 shares at $41.40.');
    expect(tp).toContain('order type: Limit on close (LOC)');
    expect(reverseSell).toBe('Reverse sell: 9 shares = 190 held ÷ 20 (half the splits), at least 1; order type: Market on close (MOC); price: market on close.');
    expect(warning).toBe('Warning: There is not enough cash for one share, so no buy orders are placed today.');
  });

  it('words the return from reverse mode with the number of splits − 1 in both languages', () => {
    expect(lookup('en', 'ib.explain.returned')).toContain('only T above the number of splits − 1');
    expect(lookup('ko', 'ib.explain.returned')).toContain('T가 분할 횟수 − 1을 넘을 때만');
  });

  it('shows a dash, not "$—", for a last close that is not known', async () => {
    await render([step('reverse-exit-test', { lastClose: '', exitAbove: '34.17', t: '39.214', tMax: 39 })]);
    expect(lines()[0]).toContain('last close (—)');
    expect(lines()[0]).not.toContain('$—');
  });

  it('writes the words and the catalog entry in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render([step('half', { t: '1.000', half: 10, which: 'second' }), step('mode', { kind: 'first-half' })]);
    expect(lines()[0]).toContain('후반전');
    expect(lines()[1]).toContain('전반전');
  });

  it('groups thousands in dollar values', async () => {
    await render([step('cash', { cash: '12345.60', unit: '1000.00', surplus: '0.00' })]);
    expect(lines()[0]).toBe('Cash $12,345.60; surplus set aside $0.00.');
  });

  it('words t-running, reverse-stay-test, the new budget sources and the price reason', async () => {
    await render([
      step('t-running', { t: '13.436', n: 40 }),
      step('reverse-stay-test', { lastClose: '31.02', line: '34.17', oneShare: '31.25', t: '39.214', tMax: 39 }),
      step('buy-amount', { source: 'budget', amount: '544.47', feePpm: 700, net: '544.09' }),
      step('buy-amount', { source: 'all-cash', amount: '544.47', feePpm: 0, net: '544.47' }),
      step('buy-amount', { source: 'quarter-capped', amount: '544.47', feePpm: 0, net: '544.47' }),
      step('reverse-entered', { on: '2026-12-02', reason: 'price', day: 1 }),
    ]);
    const [running, stay, budget, allCash, capped, entered] = lines();
    expect(running).toBe(
      'T = 13.436 of 40 splits: each buy adds (splits − T) × the cash it used ÷ the cash before it, and each sell keeps the share of T the remaining shares hold.',
    );
    expect(stay).toBe(
      'Reverse mode stays on while the last close ($31.02) is below average × (1 − accepted volatility range) = $34.17, the cash cannot buy one share at the last close with the fee ($31.25), or T (39.214) is above 39.',
    );
    expect(budget).toContain('Buy amount = cash ÷ (splits − T) = $544.47');
    expect(allCash).toContain('= all the cash (splits − T is 1 or less) =');
    expect(capped).toContain('= cash ÷ (splits − T), which is less than a quarter of the cash (reverse mode) =');
    expect(entered).toBe(
      'Reverse mode, day 1: entered on 2026-12-02 because the last close fell below average × (1 − accepted volatility range).',
    );
  });

  it('words the new steps in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render([step('t-running', { t: '13.436', n: 40 }), step('reverse-entered', { on: '2026-12-02', reason: 'price', day: 1 })]);
    expect(lines()[0]).toBe('T = 13.436 (분할 40): 매수할 때마다 (분할 수 − T) × 쓴 현금 ÷ 매수 전 현금만큼 늘고, 매도할 때마다 남은 주식의 비율만큼 줄어듭니다.');
    expect(lines()[1]).toContain('직전 종가가 평단가 × (1 − 허용 변동폭) 아래로 내려감');
  });
});
