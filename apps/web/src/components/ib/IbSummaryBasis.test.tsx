// IbSummary: the stats show what the run holds now (the books), and one line names the position today's orders were computed from when
// that differs. react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../../api.ib.types';
import { IB_DETAIL, ibPlan } from '../../testing/ib';
import { ibEarly } from '../../testing/ibEarly';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { LangProvider } = await import('../../i18n');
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

describe('IbSummary: the books and the position the orders were computed from', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (detail: IbRunDetailDto, lang?: 'ko') => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () => root.render(d(LangProvider, null, d(IbSummary, { detail }))));
  };
  const stat = (label: string) =>
    ([...container.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === label)!.nextElementSibling as HTMLElement).textContent;
  const basis = () => container.querySelector('[data-testid="ibPlanBasis"]');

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

  it('books equal to the plan: the three figures as before and no line', async () => {
    await render(IB_DETAIL);
    expect(stat('Shares')).toBe('8');
    expect(stat('Cash')).toBe('$5,131.20');
    expect(stat('Average price')).toBe('$60.86');
    expect(basis()).toBeNull();
  });

  it('an early sale counted (books 24 shares, plan 98): the stats are the books\' and the line names the plan\'s figures', async () => {
    const detail: IbRunDetailDto = {
      ...IB_DETAIL,
      books: { ...IB_DETAIL.books, shares: 24, avg: '615000', cashCents: 913_120 },
      plan: ibPlan({ shares: 98, avg: '608600', cashCents: 513_120, early: [ibEarly()] }),
    };
    await render(detail);
    expect(stat('Shares')).toBe('24');
    expect(stat('Cash')).toBe('$9,131.20');
    expect(stat('Average price')).toBe('$61.50');
    expect(basis()!.textContent).toBe(
      "Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: 98 shares, cash $5,131.20, average $60.86.",
    );
    expect(container.querySelector('[data-testid="ibAssumedIncluded"]')).not.toBeNull();
  });

  it('a fill typed for the order day (no early entry): the same shape', async () => {
    const detail: IbRunDetailDto = {
      ...IB_DETAIL,
      books: { ...IB_DETAIL.books, shares: 11, cashCents: 400_000 },
      plan: ibPlan({ early: [] }),
    };
    await render(detail);
    expect(stat('Shares')).toBe('11');
    expect(stat('Cash')).toBe('$4,000.00');
    expect(stat('Average price')).toBe('$60.86');
    expect(basis()!.textContent).toBe(
      "Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: 8 shares, cash $5,131.20, average $60.86.",
    );
  });

  it('only the average differing also names the plan\'s position', async () => {
    await render({ ...IB_DETAIL, books: { ...IB_DETAIL.books, avg: '620000' } });
    expect(stat('Average price')).toBe('$62.00');
    expect(basis()).not.toBeNull();
  });

  it('is worded in Korean with the same figures', async () => {
    await render({ ...IB_DETAIL, books: { ...IB_DETAIL.books, shares: 11 } }, 'ko');
    const text = basis()!.textContent!;
    expect(text).toContain('8');
    expect(text).toContain('$5,131.20');
    expect(text).toContain('$60.86');
    expect(text).not.toContain('{');
  });
});
