// IbRunPage: the run's take-profit type and early days reach the dialogs of the Fills and Pending tabs (the "Filled after the close" box, the early warning).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbRunDetailDto } from '../api.ib.types';
import { elementByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_DETAIL, IB_RUN, IB_SETTINGS, ibPlan } from '../testing/ib';
import { IB_DAY_FILLED, ibAssumedDetail } from '../testing/ibAssumed';
import { ibEarly } from '../testing/ibEarly';
import { ibViewOf } from '../testing/ibPending';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');
const { LangProvider } = await import('../i18n');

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

describe('IbRunPage dialogs of take-profit fills', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let detail: IbRunDetailDto = IB_DETAIL;

  const render = async (tab: 'fills' | 'pending') => {
    await act(async () => root.render(d(LangProvider, null, d(IbRunPage, tab === 'pending' ? { id: 5, initialTab: 'pending' } : { id: 5 }))));
    await h.flush();
  };
  const loc = (over: Partial<IbRunDetailDto>): IbRunDetailDto => ({
    ...IB_DETAIL, ...over, run: { ...IB_RUN, settings: { ...IB_SETTINGS, takeProfitType: 'loc' } },
  });
  const box = () => document.querySelector('[data-testid="ibFillAfterClose"], [data-testid^="ibAssumedAfterClose-"]');

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    detail = IB_DETAIL;
    installFetchStub([
      { url: '/cycles', json: [] },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { url: '/corrections', json: [] },
      { url: '/pending/view', get json() { return ibViewOf(detail.plan.assumedDays); } },
      { url: '/pending', json: [] },
      { url: '/api/ib/runs/5', get json() { return detail; } },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('the fill dialog has the box for a take-profit fill of a normal run, and not of a loc run', async () => {
    await render('fills');
    await h.clickId('ibAddFill');
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(box()).not.toBeNull();
    await act(async () => root.render(null));

    detail = loc({});
    await render('fills');
    await h.clickId('ibAddFill');
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(box()).toBeNull();
  });

  it('the fill dialog warns of the early take-profit a fill of another kind takes away', async () => {
    detail = { ...IB_DETAIL, warnDays: [{ date: '2026-12-08', assumedFills: null }], plan: ibPlan({ early: [ibEarly({ date: '2026-12-08' })] }) };
    await render('fills');
    await h.clickId('ibAddFill');
    await h.type('ibFillDateInput', '2026-12-08');
    await h.choose('ibFillKindSelect', 'quarter');
    expect(elementByTestId('ibFillSettleWarning').textContent).toContain('The take-profit assumed for that day will no longer count.');
  });

  it('a new fill is dated today when today\'s take-profit is assumed, and the day the server gives otherwise', async () => {
    const dateOf = () => (elementByTestId('ibFillDateInput') as HTMLInputElement).value;
    expect(IB_DETAIL.today).toBe('2026-12-08');
    expect(IB_DETAIL.fillDate).toBe('2026-12-07');
    for (const [early, want] of [
      [[ibEarly({ date: '2026-12-08', why: 'assumed' })], '2026-12-08'],
      [[ibEarly({ date: '2026-12-08', why: 'booked' })], '2026-12-07'],
      [[ibEarly({ date: '2026-12-08', why: 'misfit' })], '2026-12-07'],
      [[ibEarly({ date: '2026-12-07', why: 'assumed' })], '2026-12-07'],
      [[], '2026-12-07'],
    ] as const) {
      detail = { ...IB_DETAIL, plan: ibPlan({ early: [...early] }) };
      await render('fills');
      await h.clickId('ibAddFill');
      expect(dateOf()).toBe(want);
      await act(async () => root.render(null));
    }
  });

  it('"Edit and book" has the box on a take-profit line of a normal run, and not of a loc run', async () => {
    const day = { ...IB_DAY_FILLED, rows: IB_DAY_FILLED.rows.map((r) => (r.kind === 'take-profit' ? { ...r, outcome: 'filled' as const, fillPrice: r.price, feeCents: 31 } : r)) };
    detail = ibAssumedDetail([day]);
    await render('pending');
    await h.clickId('ibEditAndBook-2026-12-07');
    expect(box()).not.toBeNull();
    await act(async () => root.render(null));

    detail = { ...ibAssumedDetail([day]), run: loc({}).run };
    await render('pending');
    await h.clickId('ibEditAndBook-2026-12-07');
    expect(box()).toBeNull();
  });
});
