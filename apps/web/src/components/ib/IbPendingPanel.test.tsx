// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbRunDetailDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { ibPlan } from '../../testing/ib';
import { IB_DAY_FILLED, IB_DAY_MISFIT, IB_DAY_NO_CLOSE, IB_DAY_QUIET, ibAssumedDetail } from '../../testing/ibAssumed';
import { ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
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

const EMPTY = 'Nothing is waiting for review.';
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [], resent: false } as unknown };

describe('IbPendingPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  // The view shows the detail's assumed days. The tab reads it when it mounts and after its own settles, not when the page hands it another
  // detail: `opened` is the tab as the page opens it anew (its `key` changes), `mount` the same tab with the run read again.
  let opened = 0;
  const mount = async (detail: IbRunDetailDto, anew = true) => {
    if (anew) {
      opened += 1;
      setIbTab(detail.plan.assumedDays);
    }
    await act(async () => root.render(d(IbPendingPanel, { key: opened, runId: 5, detail, onChanged: () => (changed += 1) })));
    await h.flush();
  };
  const mountDays = (days: IbAssumedDayDto[], anew = true) => mount(ibAssumedDetail(days), anew);
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const day = (date: string) => byId(`ibReviewGroup-5-${date}`);
  const dayIds = () => [...document.querySelectorAll('[data-testid^="ibReviewGroup-"]')].map((e) => e.getAttribute('data-testid'));
  const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;

  beforeEach(() => {
    changed = 0;
    resetIbTab();
    calls = installFetchStub([put, ...ibTabRoutes]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('says so when no day is assumed, with no button', async () => {
    await mountDays([]);
    expect(byId('ibPendingPanel')!.getAttribute('data-run-id')).toBe('5');
    expect(container.textContent).toContain(EMPTY);
    expect(byId('ibNotCountedYet')).toBeNull();
    expect(dayIds()).toEqual([]);
  });

  it('notes the day whose close is not stored yet, with or without assumed days', async () => {
    await mount(ibAssumedDetail([], { plan: ibPlan({ notCountedYet: '2026-12-09' }) }));
    expect(byId('ibNotCountedYet')!.textContent).toBe("The close of 2026-12-09 is not stored yet, so that day's fills are not counted yet.");
    expect(byId('ibNotCountedYet')!.getAttribute('role')).toBe('status');

    await mount(ibAssumedDetail([IB_DAY_FILLED], { plan: ibPlan({ assumedDays: [IB_DAY_FILLED], notCountedYet: '2026-12-08' }) }));
    expect(byId('ibNotCountedYet')!.textContent).toContain('The close of 2026-12-08 is not stored yet');
  });

  it('shows a day as a group of the view with its close and high, one line per order sent, and "Edit and book"', async () => {
    await mountDays([IB_DAY_FILLED]);
    expect(byId('ibReviewDay-5-2026-12-07')!.textContent).toBe('close $60.00 · high $61.20');
    expect(day('2026-12-07')!.querySelectorAll('[data-testid^="ibReviewLine-2026-12-07#A"]')).toHaveLength(8);
    expect(byId('ibReviewBand-5-2026-12-07')!.textContent).toContain('8 assumed orders');
    expect(byId('ibAssumedFlag-2026-12-07')).toBeNull();
    expect(byId('ibEditAndBook-2026-12-07')!.textContent).toBe('Edit and book');
    expect(day('2026-12-07')!.contains(byId('ibEditAndBook-2026-12-07'))).toBe(true);
    // No table of the day is left on the tab: the view's lines replace it.
    expect(byId('ibPendingPanel')!.querySelector('table')).toBeNull();
  });

  it('a market-on-close order is a line with no order price, and an order the owner booked is no line', async () => {
    const rows = [
      { ...IB_DAY_MISFIT.rows[0]! },
      { ...IB_DAY_MISFIT.rows[1]! },
      { ...IB_DAY_FILLED.rows[7]!, outcome: 'booked' as const },
    ];
    await mountDays([{ ...IB_DAY_MISFIT, flag: null, rows }]);
    expect(byId('ibReviewSide-2026-12-08#A0')!.textContent).toContain('MOC');
    expect(byId('ibReviewOrder-2026-12-08#A0')!.textContent).toBe('Reverse sell');
    expect(byId('ibReviewLine-2026-12-08#A2')).toBeNull();
    expect(byId('ibReviewDay-5-2026-12-08')!.textContent).toBe('close $55.00');
  });

  it('shows a flagged day with its flag in words and the button, also when it has orders', async () => {
    await mountDays([IB_DAY_NO_CLOSE]);
    expect(byId('ibReviewDay-5-2026-12-08')).toBeNull();
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
    expect(byId('ibEditAndBook-2026-12-08')).not.toBeNull();

    await mountDays([IB_DAY_MISFIT]);
    expect(byId('ibReviewDay-5-2026-12-08')!.textContent).toBe('close $55.00');
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toContain('The books cannot carry what the close implies');
    // Nothing is assumed on a flagged day: its orders and "Nothing filled" are ticked by hand only.
    expect((byId('ibReviewBox-2026-12-08#A0') as HTMLInputElement).checked).toBe(false);
    expect(byId('ibReviewWhy-2026-12-08#N')!.textContent).toBe('the close does not say it filled: tick it by hand');
  });

  it('a misfit day reads the split text while an assumed split blocks the books, the general text otherwise', async () => {
    await mount(ibAssumedDetail([IB_DAY_MISFIT], { plan: ibPlan({ blocked: 'split-books', assumedDays: [IB_DAY_MISFIT] }) }));
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toBe(
      "An assumed split leaves the books below zero, so nothing is assumed for this day. Answer the split above first, then book this day's fills.",
    );
    await mount(ibAssumedDetail([IB_DAY_MISFIT], { plan: ibPlan({ blocked: 'paused', assumedDays: [IB_DAY_MISFIT] }) }));
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toContain('The books cannot carry what the close implies');
    await mount(ibAssumedDetail([{ ...IB_DAY_NO_CLOSE }], { plan: ibPlan({ blocked: 'split-books', assumedDays: [IB_DAY_NO_CLOSE] }) }));
    expect(byId('ibAssumedFlag-2026-12-08')!.textContent).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
  });

  it('lists the days as given, oldest first, a day with nothing assumed filled like any other', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]);
    expect(dayIds()).toEqual(['ibReviewGroup-5-2026-12-07', 'ibReviewGroup-5-2026-12-08', 'ibReviewGroup-5-2026-12-09']);
    expect(byId('ibReviewOutcome-2026-12-09#A1')!.textContent).toBe('uncertain (not reached while the order was live, as far as the stored prices show)');
    expect(byId('ibEditAndBook-2026-12-09')).not.toBeNull();
  });

  it('has no "Filled as assumed" button, whatever days are assumed', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]);
    expect(container.textContent).not.toContain('Filled as assumed');
    // Two unflagged days: the panel still shows the view, and "Edit and book" stays in reach.
    expect(dayIds()).toEqual(['ibReviewGroup-5-2026-12-07', 'ibReviewGroup-5-2026-12-08', 'ibReviewGroup-5-2026-12-09']);
    expect(byId('ibEditAndBook-2026-12-07')).not.toBeNull();
    expect(byId('ibEditAndBook-2026-12-09')).not.toBeNull();
  });

  it('"Edit and book" opens the dialog of that day, and a booking there reports the change and closes it', async () => {
    await mountDays([IB_DAY_FILLED, IB_DAY_NO_CLOSE]);
    await h.clickId('ibEditAndBook-2026-12-07');
    expect(dialogText()).toContain('Fills of 2026-12-07');
    expect(h.value('ibAssumedShares-0')).toBe('3');
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(0);

    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PUT');
    expect(calls[0]!.url).toBe('/api/ib/runs/5/assumed/2026-12-07');
    expect(h.dialogOpen()).toBe(false);
    expect(changed).toBe(1);
  });
});
