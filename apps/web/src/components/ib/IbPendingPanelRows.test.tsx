// IbPendingPanel with screenshot fills waiting: the rows sit in their assumed day's group, a settle re-reads the view, and an edit of a
// row that is no longer waiting says so. The rows' own notes and links are covered by IbReview.test.tsx and IbReviewNarrow.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL, ibTab, ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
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

// Row 41 is dated 2026-12-07, an assumed day; its screenshot is gone, so a reject of it asks nothing.
const ASSUMED = { ...IB_PENDING_BY_LABEL['as-expected'], hasImage: false };
const OTHER = { ...IB_PENDING_BY_LABEL['no-orders'] };
const DAYS = [IB_DAY_FILLED, IB_DAY_NO_CLOSE];
const post = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const book = { url: '/api/ib/runs/5/assumed/', method: 'PUT' as const, status: 201, json: { ids: [], resent: false } };
const L41 = 'ibReviewBox-2026-12-07#L41';
const SETTLES = ['ibFilledAsAssumed', 'ibEditAndBook-2026-12-07'];

describe('IbPendingPanel with waiting screenshot fills', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let changed = 0;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const groups = () => [...document.querySelectorAll('[data-testid^="ibReviewGroup-"]')].map((e) => e.getAttribute('data-testid'));
  /** The view rests a row's links through the fieldset around them. */
  const linksRest = (id: number) => btn(`ibPendingReject-${id}`).closest('fieldset')!.disabled;
  const mount = async () => {
    await act(async () => root.render(d(IbPendingPanel, { runId: 5, detail: ibAssumedDetail(DAYS), onChanged: () => (changed += 1) })));
    await h.flush();
  };

  beforeEach(() => {
    post.status = 200;
    changed = 0;
    resetIbTab();
    setIbTab(DAYS, [ASSUMED, OTHER]);
    installFetchStub([post, book, ...ibTabRoutes]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it("puts the rows of an assumed day in that day's group, its assumed orders listed as replaced, and the rows of any other day in a group of their own, oldest first", async () => {
    await mount();
    expect(groups()).toEqual(['ibReviewGroup-5-2026-12-04', 'ibReviewGroup-5-2026-12-07', 'ibReviewGroup-5-2026-12-08']);
    const day = byId('ibReviewGroup-5-2026-12-07')!;
    expect(day.querySelector('[data-testid="ibPendingEdit-41"]')).not.toBeNull();
    expect(day.querySelector('[data-testid="ibReviewReplaced-5-2026-12-07"]')!.querySelectorAll('[data-part="order"]')).toHaveLength(8);
    // The day keeps its close and high and its "Edit and book", from the run detail.
    expect(byId('ibReviewDay-5-2026-12-07')!.textContent).toBe('close $60.00 · high $61.20');
    expect(day.contains(btn('ibEditAndBook-2026-12-07'))).toBe(true);
    expect(byId('ibReviewGroup-5-2026-12-04')!.querySelector('[data-testid="ibPendingEdit-45"]')).not.toBeNull();
    expect(byId('ibReviewReplaced-5-2026-12-04')).toBeNull();
    expect(byId('ibEditAndBook-2026-12-04')).toBeNull();
    expect(ibTab.view.gets).toBe(1);
  });

  it('shows the assumed days alone when nothing waits', async () => {
    setIbTab(DAYS, []);
    await mount();
    expect(groups()).toEqual(['ibReviewGroup-5-2026-12-07', 'ibReviewGroup-5-2026-12-08']);
    expect(container.querySelector('[data-testid^="ibPendingEdit-"], [data-testid^="ibPendingReject-"]')).toBeNull();
    expect(byId('ibReviewReplaced-5-2026-12-07')).toBeNull();
  });

  it('reads the view again after "Filled as assumed" and after "Edit and book", as the days and the labels may change', async () => {
    await mount();
    setIbTab([IB_DAY_NO_CLOSE], [{ ...ASSUMED, label: 'already-booked' }]);
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm', document.querySelector('[role="dialog"]')!);
    expect(ibTab.view.gets).toBe(2);
    expect(byId('ibPendingLabel-41')!.textContent).toBe('already booked');
    expect(changed).toBe(1);

    setIbTab([]);
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(ibTab.view.gets).toBe(3);
    expect(byId('ibPendingEdit-41')).toBeNull();
    expect(byId('ibReviewEmpty')).not.toBeNull();
  });

  it('closes the edit dialog and says why the row is gone when the row was decided elsewhere', async () => {
    Object.assign(ibTab.put, { status: 409, json: { error: 'ib-not-pending' } });
    await mount();
    setIbTab(DAYS, [OTHER]);
    await h.clickId('ibPendingEdit-41');
    await h.submit();
    expect(h.dialogOpen()).toBe(false);
    expect(ibTab.view.gets).toBe(2);
    expect(byId('ibPendingEdit-41')).toBeNull();
    expect(byId('ibPendingPanelError')!.textContent).toBe('That screenshot fill was already confirmed or rejected.');
    expect(changed).toBe(1);
  });

  it('keeps every box, row link, "Confirm checked" and the settle buttons disabled while the view is read again after a settle', async () => {
    await mount();
    const hold = holdNext('GET', '/pending/view');
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm', document.querySelector('[role="dialog"]')!);
    expect(changed).toBe(1);
    for (const id of [L41, 'ibReviewConfirm', ...SETTLES]) expect(btn(id).disabled).toBe(true);
    expect(linksRest(41)).toBe(true);
    await act(async () => hold.release());
    await h.flush();
    for (const id of [L41, 'ibReviewConfirm', ...SETTLES]) expect(btn(id).disabled).toBe(false);
    expect(linksRest(41)).toBe(false);
  });

  it('keeps the settle buttons disabled while a row action runs, and the view while a settle runs', async () => {
    await mount();
    const held = holdNext('POST', '/reject');
    await act(async () => btn('ibPendingReject-41').click());
    await h.flush();
    for (const id of SETTLES) expect(btn(id).disabled).toBe(true);
    await act(async () => held.release());
    await h.flush();
    for (const id of SETTLES) expect(btn(id).disabled).toBe(false);

    const settle = holdNext('POST', '/api/ib/runs/5/assumed');
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm', document.querySelector('[role="dialog"]')!);
    for (const id of [L41, 'ibReviewConfirm']) expect(btn(id).disabled).toBe(true);
    expect(linksRest(41)).toBe(true);
    await act(async () => settle.release());
    await h.flush();
    expect(btn('ibReviewConfirm').disabled).toBe(false);
    expect(linksRest(41)).toBe(false);
  });
});
