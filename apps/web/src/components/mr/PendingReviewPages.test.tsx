// The MR Pending page and a run page's Pending tab on the two-sided view (spec D18, D29, D-MR5; Review Focus 5): a head per run, the tab's
// own run, no Corrections list, a run refused as a whole, a closed run, and the reads that follow a press and a return to the window.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register() (see PendingReview.test.tsx).
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import type { ViewGroupWire, ViewSideWire } from '../pending/pendingViewTypes';
import { mrReviewKit } from '../../testing/mrReviewKit';
import { BUYS, MR_BUYS, MR_SELLS, SELLS, mrPendingRoutes, mrViewOf, pageView, press12, press14, resetMrPendingRoutes, run12, run14, runsList, tabView } from '../../testing/mrPending';
import { dayResult } from '../../testing/pendingReviewPage';
import { withVersion } from '../../testing/pendingView';
import { RUN, SUB_ROUTES, buttonByText } from '../../testing/runDetail';
import { splitRoute } from '../../testing/runSplits';
import { countGets } from '../../testing/upload';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPendingPage } = await import('../../pages/MrPending');
const { MrRunPage } = await import('../../pages/MrRun');

const d = React.createElement;
const { h, byId, btn, text, ids, box, clickBox: untick, picker, pick, confirmChecked } = mrReviewKit(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const CLOSED = 'This run is closed: its books can no longer be changed.';

describe('the MR Pending page and the run page tab on the two-sided view', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  // The run page's own routes come before the list of runs, which would answer them: the stub matches by substring.
  const runPage = [splitRoute(12), ...SUB_ROUTES.slice(1), { url: '/api/mr/runs/12', json: { ...RUN, id: 12, ticker: 'SOXL', costPpm: 700 } }];
  const openPage = async () => {
    await act(async () => root.render(d(MrPendingPage)));
    await h.flush();
  };
  const openTab = async () => {
    await act(async () => root.render(d(MrRunPage, { id: 12, initialTab: 'pending' })));
    await h.flush();
  };

  beforeEach(() => {
    resetMrPendingRoutes();
    calls = installFetchStub([...runPage, ...mrPendingRoutes]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it("the Pending page shows a run head per MR run; the run page's tab asks for its runId", async () => {
    await openPage();
    expect(container.querySelector('h1')?.textContent).toBe('Pending');
    expect(container.querySelectorAll('[data-testid="mrReview"]')).toHaveLength(1);
    expect(ids(/^mrReviewRun-/)).toEqual(['mrReviewRun-12', 'mrReviewRun-14']);
    expect(text('mrReviewRunTitle-12')).toBe('MR run #12 · SOXL');
    expect(text('mrReviewRunCount-12')).toBe('2 groups waiting');
    expect(text('mrPendingHeld-12')).toBe('2/5 buckets held · 20 sh');
    expect(byId('mrPendingHeld-14')).toBeNull();
    expect(byId('mrReviewRun-12')!.querySelector('a[href="#/mr/12"]')!.textContent).toBe('Semis');
    expect(text('mrReviewRunTitle-14')).toBe('MR run #14 · TQQQ');
    expect(text(`mrReviewGroupHead-14-${BUYS}`)).toBe('Buy TQQQ · Tue 2026-12-08');
    expect([pageView.gets, tabView.gets]).toEqual([1, 0]);
    // The edit dialog of a row shows the automatic fee at its own run's cost.
    await h.clickId('mrPendingEdit-41');
    expect(document.querySelector('[role="dialog"] h3')?.textContent).toBe('Edit waiting fill · SOXL');
    expect((elementByTestId('mrPendingFeeInput') as HTMLInputElement).placeholder).toBe('auto $0.69');

    act(() => root.unmount());
    root = createRoot(container);
    await openTab();
    expect([pageView.gets, tabView.gets]).toEqual([1, 1]);
    expect(runsList.gets).toBe(0);
    expect(ids(/^mrReviewRun-/)).toEqual([]);
    expect(ids(/^mrReviewGroup-/)).toEqual([`mrReviewGroup-12-${BUYS}`, `mrReviewGroup-12-${SELLS}`]);
    // A run's tab leaves the ticker out of its group heads: the page is the run's.
    expect(text(`mrReviewGroupHead-12-${BUYS}`)).toBe('Buy Tue 2026-12-08');
  });

  it("there is no Corrections list on the Pending page or the run's Pending tab", async () => {
    const corrections = countGets('/api/mr/corrections');
    await openPage();
    expect(container.textContent).not.toContain('Corrections (from screenshots)');
    expect(container.textContent).not.toContain('Unconfirmed fills');
    expect(h.findButton('Apply')).toBeUndefined();
    // The correction is a line of the view, with Dismiss.
    expect(text(`mrReviewKind-${BUYS}#C7`)).toBe('Update');
    expect(btn('mrPendingDismiss-7').textContent).toBe('Dismiss');
    act(() => root.unmount());
    root = createRoot(container);
    await openTab();
    expect(container.textContent).not.toContain('Corrections (from screenshots)');
    expect(btn('mrPendingDismiss-7').textContent).toBe('Dismiss');
    expect(corrections()).toBe(0);
  });

  it("a closed run's 409 does not stop the next run's press", async () => {
    press12.status = 409;
    press12.json = { error: 'run-closed' };
    press14.json = { days: [dayResult('2026-12-08', [BUYS], 'done', { booked: 1 })], ask: null };
    await openPage();
    await untick(SELLS, 'L44');
    pageView.body = mrViewOf({ ...run12, status: 'closed' });
    await confirmChecked();
    expect(calls.map((c) => c.url)).toEqual(['/api/mr/runs/12/pending/confirm-checked', '/api/mr/runs/14/pending/confirm-checked']);
    expect(text('mrReviewRunError-12')).toBe(CLOSED);
    expect(text('confirmCheckedRunError-12')).toContain(CLOSED);
    expect(text('confirmCheckedDay-14-2026-12-08')).toContain('Done · 1 booked');
    // The page reads again once, after both runs were pressed; the closed run's head says what is left to do.
    expect(pageView.gets).toBe(2);
    expect(byId('mrReviewRun-12')!.textContent).toContain('Run closed: only Reject is possible.');
  });

  it('a closed run: boxes greyed, no Edit and no picker, Reject and Dismiss stay', async () => {
    const off = (s: ViewSideWire | null): ViewSideWire | null => (s === null ? null : { ...s, disabled: 'run-closed' });
    const closed = (g: ViewGroupWire): ViewGroupWire => ({ ...g, lines: g.lines.map((l) => ({ ...l, left: off(l.left), right: off(l.right) })) });
    pageView.body = mrViewOf({ ...run12, status: 'closed', groups: run12.groups.map(closed) });
    await openPage();
    expect(box(BUYS, 'L41').disabled).toBe(true);
    expect(btn('mrReviewConfirm').disabled).toBe(true);
    expect(byId('mrPendingEdit-41')).toBeNull();
    expect(byId('mrPendingBucket-L41')).toBeNull();
    expect(byId('mrPendingNeedsBucket-L44')).toBeNull();
    expect(btn('mrPendingReject-41').disabled).toBe(false);
    expect(btn('mrPendingDismiss-7').disabled).toBe(false);
  });

  it('a press on the run page reads the view once more and the run once more', async () => {
    await openTab();
    const run = countGets('/api/mr/runs/12');
    const shared = countGets('/api/runs/12');
    await untick(SELLS, 'L44');
    press12.json = { days: [dayResult('2026-12-08', [BUYS], 'done', { booked: 1, applied: 1 })], ask: null };
    tabView.body = mrViewOf({ ...run12, groups: [MR_SELLS] });
    await confirmChecked();
    expect(tabView.gets).toBe(2);
    // The run itself, and of its shared addresses only the split hold.
    expect([run(), shared()]).toEqual([1, 1]);
    expect(ids(/^mrReviewGroup-/)).toEqual([`mrReviewGroup-12-${SELLS}`]);
    // A click on the tab again reads the view again.
    await act(async () => buttonByText('Pending').click());
    await h.flush();
    expect(tabView.gets).toBe(3);
  });

  it('on the run page, the popup of a press that did not write everything outlives the re-read of the view and of the run', async () => {
    await openTab();
    const run = countGets('/api/mr/runs/12');
    const shared = countGets('/api/runs/12');
    await untick(SELLS, 'L44');
    press12.json = { days: [dayResult('2026-12-08', [BUYS], 'stale')], ask: null };
    tabView.body = mrViewOf({ ...run12, groups: [withVersion(MR_BUYS, 'ffffffffffffffff'), MR_SELLS] });
    await confirmChecked();
    // The view and the run were both read again, and the panels the page keys on its counter were drawn anew; the popup is open.
    expect(tabView.gets).toBe(2);
    expect([run(), shared()]).toEqual([1, 1]);
    expect(byId('confirmCheckedAlert')!.closest('[role="alertdialog"]')).not.toBeNull();
    expect(text('confirmCheckedAlertWhy-12-2026-12-08')).toBe('The page was out of date and has been read again.');
    // A return to the window reads the run and the view once more: still open.
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await h.flush();
    expect(tabView.gets).toBe(3);
    expect(text('confirmCheckedAlertWhy-12-2026-12-08')).toBe('The page was out of date and has been read again.');
    await h.clickId('confirmCheckedAlertOk');
    expect(byId('confirmCheckedAlert')).toBeNull();
    expect(text('confirmCheckedDay-12-2026-12-08')).toBe('2026-12-08: Changed: read again');
  });

  it('a return to the window reads the view again and keeps the ticks and a picked bucket', async () => {
    await openPage();
    await untick(BUYS, 'C7');
    await pick('L41', '4');
    pageView.body = mrViewOf(run12);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await h.flush();
    expect(pageView.gets).toBe(2);
    // The view carries each run's cost: the runs are never read.
    expect(runsList.gets).toBe(0);
    expect(ids(/^mrReviewRun-/)).toEqual(['mrReviewRun-12']);
    expect(box(BUYS, 'C7').checked).toBe(false);
    expect(picker('L41').value).toBe('4');
  });

  it('nothing waiting says so; a failed read shows the error with Retry', async () => {
    pageView.body = mrViewOf();
    await openPage();
    expect(text('mrReviewEmpty')).toBe('Nothing is waiting for review.');
    act(() => root.unmount());
    root = createRoot(container);
    pageView.status = 500;
    pageView.body = { error: 'boom' };
    await openPage();
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('The server had a problem (boom). Try again; if it keeps failing, check the server log.');
    pageView.status = 200;
    pageView.body = mrViewOf(run14);
    await h.click('Retry');
    expect(ids(/^mrReviewRun-/)).toEqual(['mrReviewRun-14']);
  });
});
