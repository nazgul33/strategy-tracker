// IbSummary: "These figures include assumed fills." also when an early take-profit is assumed. The Value and Fees stats come from the books,
// which count every assumed early sale (the order day's own too: `sliceOf` adds `countedFillsOf`, the early fills included); the plan's Shares,
// Cash and Average price count only one dated before the plan's day.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbEarlyDto, IbPlanDto } from '../../api.ib.types';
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

describe('IbSummary and early take-profits', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const line = async (plan: Partial<IbPlanDto>) => {
    const detail = { ...IB_DETAIL, plan: ibPlan({ date: '2026-12-08', ...plan }) };
    await act(async () => root.render(d(LangProvider, null, d(IbSummary, { detail }))));
    return container.querySelector('[data-testid="ibAssumedIncluded"]')?.textContent ?? null;
  };
  const early = (over: Partial<IbEarlyDto>) => [ibEarly(over)];
  const INCLUDED = 'These figures include assumed fills.';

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

  it('says so for an assumed early day dated before the plan day', async () => {
    expect(await line({ early: early({ date: '2026-12-07' }) })).toBe(INCLUDED);
  });

  it('says so for an assumed early day dated the plan day too, whose sale the books (Value, Fees) count', async () => {
    expect(await line({ early: early({ date: '2026-12-08' }) })).toBe(INCLUDED);
  });

  it('says nothing for a misfit or booked early day, an empty list or a plan with no early list', async () => {
    expect(await line({ early: early({ date: '2026-12-07', why: 'misfit' }) })).toBeNull();
    expect(await line({ early: early({ date: '2026-12-07', why: 'booked' }) })).toBeNull();
    expect(await line({ early: [] })).toBeNull();
    const { early: _early, ...old } = ibPlan({ date: '2026-12-08' });
    const detail = { ...IB_DETAIL, plan: old as IbPlanDto };
    await act(async () => root.render(d(LangProvider, null, d(IbSummary, { detail }))));
    expect(container.querySelector('[data-testid="ibAssumedIncluded"]')).toBeNull();
  });
});
