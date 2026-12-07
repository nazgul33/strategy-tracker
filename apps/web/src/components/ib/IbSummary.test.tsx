// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbRunDetailDto } from '../../api.ib.types';
import { IB_DETAIL, ibPlan } from '../../testing/ib';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE, IB_DAY_QUIET } from '../../testing/ibAssumed';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSummary } = await import('./IbSummary');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('IbSummary', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (detail: IbRunDetailDto) => {
    await act(async () => root.render(d(IbSummary, { detail })));
  };
  const valueEl = (label: string) =>
    [...container.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === label)!
      .nextElementSibling as HTMLElement;
  const stat = (label: string) => valueEl(label).textContent;
  const note = () => container.querySelector('[data-testid="ibPlanBasis"]');

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('shows the cycle line and every stat of the first-half case', async () => {
    await render(IB_DETAIL);
    expect(container.querySelector('[data-testid="ibCycleLine"]')!.textContent).toBe('Cycle 1 · started 2026-12-07');
    expect(stat('Mode')).toBe('First half');
    expect(stat('T')).toBe('1.000');
    expect(stat('Star %')).toBe('18%');
    expect(stat('Star price')).toBe('$71.81');
    expect(stat('Average price')).toBe('$60.86');
    expect(stat('Shares')).toBe('8');
    expect(stat('Cash')).toBe('$5,131.20');
    expect(stat('Surplus')).toBe('$0.00');
    expect(stat('Pool')).toBe('$10,000.00');
    expect(stat('Unit')).toBe('$500.00');
    expect(stat('Total fees')).toBe('$0.00');
    expect(stat('Value')).toBe('$5,611.20');
    expect(valueEl('Value').nextElementSibling!.textContent).toBe('at $60.00 on 2026-12-07');
    expect(stat('Reference price')).toBe('$60.00');
    expect(valueEl('Reference price').nextElementSibling!.textContent).toBe('pre-market price');
    expect(note()).toBeNull();
  });

  it('shows dashes where the detail has null', async () => {
    await render({
      ...IB_DETAIL,
      lastClose: null,
      books: { ...IB_DETAIL.books, avg: null, evalCents: null, valueCents: null },
      plan: ibPlan({ avg: null, ref: null, starPrice: null, starPpm: null }),
    });
    for (const label of ['Star %', 'Star price', 'Average price', 'Value', 'Reference price']) expect(stat(label)).toBe('—');
    expect(valueEl('Value').nextElementSibling).toBeNull();
    expect(valueEl('Reference price').nextElementSibling).toBeNull();
    expect(stat('Cash')).toBe('$5,131.20');
  });

  it('shows the five-day star price and no star % in reverse mode, with the reverse day', async () => {
    await render({
      ...IB_DETAIL,
      plan: ibPlan({ kind: 'reverse', mode: 'reverse', reverseDay: 3, starPpm: null, starPrice: '361400', t: '32.810' }),
    });
    expect(stat('Mode')).toBe('Reverse day 3');
    expect(stat('Five-day star price')).toBe('$36.14');
    expect([...container.querySelectorAll('*')].some((e) => e.children.length === 0 && e.textContent === 'Star %')).toBe(false);
  });

  it('takes every figure from the books, with a line naming the plan\'s position when they differ', async () => {
    await render({
      ...IB_DETAIL,
      books: { ...IB_DETAIL.books, shares: 11, valueCents: 700_000, runFeesCents: 123 },
    });
    expect(stat('Shares')).toBe('11');
    expect(stat('Value')).toBe('$7,000.00');
    expect(stat('Total fees')).toBe('$1.23');
    expect(note()!.textContent).toBe(
      "Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: 8 shares, cash $5,131.20, average $60.86.",
    );
  });

  const included = () => container.querySelector('[data-testid="ibAssumedIncluded"]');
  const withDays = (days: IbAssumedDayDto[]): IbRunDetailDto => ({
    ...IB_DETAIL,
    pendingCount: days.filter((day) => day.open).length,
    plan: ibPlan({ assumedDays: days }),
  });

  it('says that the figures include assumed fills when a listed day has a filled row, under the figures it qualifies', async () => {
    await render(withDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]));
    expect(included()!.textContent).toBe('These figures include assumed fills.');
    expect(container.querySelector('[data-testid="ibCycleLine"]')!.compareDocumentPosition(included()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('[data-testid="ibSummary"]')!.contains(included()!)).toBe(true);
    expect(stat('Cash')).toBe('$5,131.20');
  });

  it('says nothing when only days that could not be assumed are open, though they are counted as pending', async () => {
    const detail = withDays([IB_DAY_NO_CLOSE, IB_DAY_MISFIT]);
    expect(detail.pendingCount).toBe(2);
    await render(detail);
    expect(included()).toBeNull();
  });

  it('says nothing when a listed day has no filled row, or when no day is listed', async () => {
    await render(withDays([IB_DAY_QUIET]));
    expect(included()).toBeNull();
    await render({ ...IB_DETAIL, pendingCount: 0 });
    expect(included()).toBeNull();
  });

  it('a plan with budgetCents shows "Daily budget"; one with unitCents shows "Unit"', async () => {
    const { unitCents: _unit, ...engine5 } = IB_DETAIL.plan;
    await render({ ...IB_DETAIL, plan: { ...engine5, budgetCents: 31_250 } });
    expect(stat('Daily budget')).toBe('$312.50');
    expect([...container.querySelectorAll('dt, div, span')].some((e) => e.children.length === 0 && e.textContent === 'Unit')).toBe(false);
    await render(IB_DETAIL);
    expect(stat('Unit')).toBe('$500.00');
  });
});
