// IbOrdersPanel: where today's take-profit was reached, from `plan.early`.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto, IbRunDetailDto } from '../../api.ib.types';
import { IB_DETAIL, ibPlan } from '../../testing/ib';
import { ibEarly } from '../../testing/ibEarly';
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

  const renderPlan = async (plan: IbPlanDto) => {
    const detail: IbRunDetailDto = { ...IB_DETAIL, plan };
    await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail, onChanged: () => {} }))));
    await h.flush();
  };
  const render = (plan: Partial<IbPlanDto>) => renderPlan(ibPlan(plan));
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

  it('says that nothing is assumed when the price was reached and the books do not fit', async () => {
    await render({ early: [ibEarly({ why: 'misfit' })] });
    expect(notes()[0]!.textContent).toBe(MISFIT);
  });

  it('says nothing for a booked take-profit, an empty list, a day that is not the plan day or a plan with no early list', async () => {
    await render({ early: [ibEarly({ why: 'booked' })] });
    expect(notes()).toHaveLength(0);
    await render({ early: [] });
    expect(notes()).toHaveLength(0);
    await render({ early: [ibEarly({ date: '2026-12-07' })] });
    expect(notes()).toHaveLength(0);
    expect(rows()).toHaveLength(7);
    const { early: _early, ...old } = ibPlan();
    await renderPlan(old as IbPlanDto);
    expect(notes()).toHaveLength(0);
    expect(rows()).toHaveLength(7);
  });

  it('names the order in a line of its own when the plan has no take-profit row for it: another price, or a blocked plan', async () => {
    await render({ early: [ibEarly({ order: { ...ibEarly().order, price: '725000' } })] });
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.textContent).toBe(`Take profit 6 @ $72.50. ${ASSUMED}`);
    expect(notes()[0]!.tagName).toBe('P');
    expect(notes()[0]!.previousElementSibling!.querySelector('table')).not.toBeNull();
    await render({ blocked: 'paused', orders: [], early: [ibEarly()] });
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.textContent).toBe(`Take profit 6 @ $73.04. ${ASSUMED}`);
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
