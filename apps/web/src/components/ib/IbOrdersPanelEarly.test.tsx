// IbOrdersPanel: where today's take-profit was reached, from `plan.early`.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { IB_DETAIL, ibPlan } from '../../testing/ib';
import { SEEN_1730, ibEarly } from '../../testing/ibEarly';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbOrdersPanel } = await import('./IbOrdersPanel');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const ASSUMED = 'Price reached in the half hour from 10:00 ET (regular session); assumed filled.';
const MISFIT = "Price reached in the half hour from 10:00 ET (regular session); nothing is assumed, because it does not fit this run's fills.";

describe('IbOrdersPanel early take-profit', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async (plan: Partial<IbPlanDto>, lang?: string) => {
    if (lang !== undefined) localStorage.setItem('st-lang', lang);
    const detail: IbRunDetailDto = { ...IB_DETAIL, plan: ibPlan(plan) };
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail, onChanged: () => {} }))));
    await h.flush();
  };
  const notes = () => [...container.querySelectorAll('[data-testid="ibEarlyNote"]')];
  const rows = () => [...container.querySelectorAll('[data-testid="ibOrderRow"]')];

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

  it('marks the take-profit row with where the price was reached (a candle at 10:00, regular session)', async () => {
    await render({ early: [ibEarly()] });
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.textContent).toBe(ASSUMED);
    const takeProfit = rows().find((row) => row.textContent!.includes('Take profit'))!;
    expect(notes()[0]!.previousElementSibling === takeProfit).toBe(true);
  });

  it('words a candle at 17:30 after hours', async () => {
    await render({ early: [ibEarly({ seen: SEEN_1730, place: 'after-close' })] });
    expect(notes()[0]!.textContent).toBe('Price reached in the half hour from 17:30 ET (after hours); assumed filled.');
  });

  it('says that nothing is assumed when the price was reached and the books do not fit', async () => {
    await render({ early: [ibEarly({ why: 'misfit' })] });
    expect(notes()[0]!.textContent).toBe(MISFIT);
  });

  it('says nothing for a booked take-profit, an empty list or a day that is not the plan day', async () => {
    await render({ early: [ibEarly({ why: 'booked' })] });
    expect(notes()).toHaveLength(0);
    await render({ early: [] });
    expect(notes()).toHaveLength(0);
    await render({ early: [ibEarly({ date: '2026-12-07' })] });
    expect(notes()).toHaveLength(0);
    expect(rows()).toHaveLength(7);
  });

  it('reads a plan with no early list', async () => {
    const { early: _early, ...old } = ibPlan();
    const detail = { ...IB_DETAIL, plan: old as IbPlanDto };
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail, onChanged: () => {} }))));
    await h.flush();
    expect(notes()).toHaveLength(0);
    expect(rows()).toHaveLength(7);
  });

  it('names the order when the take-profit of the plan is not the one that was reached', async () => {
    await render({ early: [ibEarly({ order: { ...ibEarly().order, price: '725000' } })] });
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.textContent).toBe(`Take profit 6 @ $72.50. ${ASSUMED}`);
    expect(notes()[0]!.tagName).toBe('P');
    expect(notes()[0]!.previousElementSibling!.querySelector('table')).not.toBeNull();
  });

  it('shows the note of a blocked plan, whose day keeps its take-profit', async () => {
    await render({ blocked: 'paused', orders: [], early: [ibEarly()] });
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.textContent).toBe(`Take profit 6 @ $73.04. ${ASSUMED}`);
  });

  it('words the note in Korean with nothing left unwritten', async () => {
    await render({ early: [ibEarly()] }, 'ko');
    expect(notes()[0]!.textContent).toContain('10:00');
    expect(notes()[0]!.textContent).not.toMatch(/[{}]|ib\./);
  });

  it('words the not-counted-yet line with the take-profit when that day is an early day whose take-profit is assumed', async () => {
    const line = () => container.querySelector('[data-testid="ibNotCountedYet"]')!.textContent;
    await render({ notCountedYet: '2026-12-07', early: [ibEarly({ date: '2026-12-07' })] });
    expect(line()).toBe(
      "The close of 2026-12-07 is not stored yet, so that day's fills are not counted yet, except its take-profit, which is assumed filled.",
    );
    expect(notes()).toHaveLength(0);
    await render({ notCountedYet: '2026-12-07', early: [ibEarly({ date: '2026-12-07', why: 'misfit' })] });
    expect(line()).toBe("The close of 2026-12-07 is not stored yet, so that day's fills are not counted yet.");
  });
});
