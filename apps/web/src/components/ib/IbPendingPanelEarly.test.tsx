// IbPendingPanel: the early days, whose take-profit is assumed before their close is counted.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbEarlyDto, IbPlanDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { ibPlan } from '../../testing/ib';
import { IB_DAY_FILLED, ibAssumedDetail } from '../../testing/ibAssumed';
import { SEEN_1730, ibEarly } from '../../testing/ibEarly';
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

const EARLY_1000 =
  '2026-12-08: take-profit assumed filled (price reached in the half hour from 10:00, regular session); the rest is judged at the close.';
const EARLY_1730 =
  '2026-12-07: take-profit assumed filled (price reached in the half hour from 17:30, after hours); the rest is judged at the close.';

describe('IbPendingPanel early days', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (plan: Partial<IbPlanDto>) => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { plan: ibPlan({ date: '2026-12-10', assumedDays: [IB_DAY_FILLED], ...plan }) });
    await act(async () => root.render(d(IbPendingPanel, { runId: 5, detail, onChanged: () => {} })));
    await h.flush();
  };
  const early = () => [...container.querySelectorAll('[data-testid^="ibEarlyPending-"]')].map((e) => [e.getAttribute('data-testid'), e.textContent]);
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    installFetchStub([{ url: '/pending', json: [] }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('names an early day whose take-profit is assumed, above the assumed days', async () => {
    await mount({ early: [ibEarly({ date: '2026-12-08' })] });
    expect(early()).toEqual([['ibEarlyPending-2026-12-08', EARLY_1000]]);
    const line = byId('ibEarlyPending-2026-12-08')!;
    const firstDay = byId('ibAssumedDay-2026-12-07')!;
    expect(line.compareDocumentPosition(firstDay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has a line for each early day with the time of its own candle', async () => {
    await mount({ early: [ibEarly({ date: '2026-12-07', seen: SEEN_1730, place: 'after-close' }), ibEarly({ date: '2026-12-08' })] });
    expect(early()).toEqual([
      ['ibEarlyPending-2026-12-07', EARLY_1730],
      ['ibEarlyPending-2026-12-08', EARLY_1000],
    ]);
  });

  it('has no line for an early day that is not assumed, nor for a plan with no early day', async () => {
    await mount({ early: [ibEarly({ why: 'misfit' }), ibEarly({ date: '2026-12-07', why: 'booked' })] });
    expect(early()).toEqual([]);
    await mount({ early: [] });
    expect(early()).toEqual([]);
  });

  it('does not say that no day runs on assumed fills while an early take-profit is assumed', async () => {
    const EMPTY = 'No day is running on assumed fills.';
    await mount({ assumedDays: [], early: [ibEarly({ date: '2026-12-08' })] });
    expect(early()).toHaveLength(1);
    expect(container.textContent).not.toContain(EMPTY);
    await mount({ assumedDays: [], early: [] });
    expect(container.textContent).toContain(EMPTY);
  });

  it('words the not-counted-yet line with the take-profit when its day is such an early day', async () => {
    await mount({ notCountedYet: '2026-12-09', early: [ibEarly({ date: '2026-12-09' })] });
    expect(byId('ibNotCountedYet')!.textContent).toBe(
      "The close of 2026-12-09 is not stored yet, so that day's fills are not counted yet, except its take-profit, which is assumed filled.",
    );
    await mount({ notCountedYet: '2026-12-09', early: [ibEarly({ date: '2026-12-08' }) as IbEarlyDto] });
    expect(byId('ibNotCountedYet')!.textContent).toBe("The close of 2026-12-09 is not stored yet, so that day's fills are not counted yet.");
  });
});
