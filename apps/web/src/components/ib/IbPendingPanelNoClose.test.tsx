// IbPendingPanel: a no-close day whose early take-profit counts says so in its flag line, and has no early line of its own.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPlanDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
import { ibPlan } from '../../testing/ib';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, ibAssumedDetail } from '../../testing/ibAssumed';
import { ibEarly } from '../../testing/ibEarly';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');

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

const PLAIN = "No close is stored for that day. Nothing is assumed; book that day's fills.";
const WITH_SALE =
  "No close is stored for that day. Only its take-profit is assumed filled (its price was reached in the half hour from 10:00 ET, regular session); book that day's fills.";

describe('IbPendingPanel no-close day with an early take-profit', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  // IB_DAY_NO_CLOSE is 2026-12-08; the plan's day is 2026-12-10.
  const mount = async (plan: Partial<IbPlanDto>) => {
    const days = [IB_DAY_FILLED, IB_DAY_NO_CLOSE];
    const detail = ibAssumedDetail(days, { plan: ibPlan({ date: '2026-12-10', assumedDays: days, ...plan }) });
    await act(async () => root.render(d(IbPendingPanel, { runId: 5, detail, onChanged: () => {} })));
    await h.flush();
  };
  const flag = () => container.querySelector('[data-testid="ibAssumedFlag-2026-12-08"]')?.textContent;
  const early = () => [...container.querySelectorAll('[data-testid^="ibEarlyPending-"]')].map((e) => e.getAttribute('data-testid'));

  beforeEach(() => {
    resetIbTab();
    setIbTab([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    installFetchStub(ibTabRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it("says the day's take-profit is assumed filled, with its half hour and session, and has no early line of its own", async () => {
    await mount({ early: [ibEarly({ date: '2026-12-08' })] });
    expect(flag()).toBe(WITH_SALE);
    expect(early()).toEqual([]);
  });

  it('keeps the plain text when the early sale is not assumed or there is none', async () => {
    await mount({ early: [] });
    expect(flag()).toBe(PLAIN);
    await mount({ early: [ibEarly({ date: '2026-12-08', why: 'misfit' })] });
    expect(flag()).toBe(PLAIN);
    await mount({ early: [ibEarly({ date: '2026-12-07' })] });
    expect(flag()).toBe(PLAIN);
  });
});
