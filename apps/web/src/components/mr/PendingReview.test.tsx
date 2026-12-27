// A mean-reversion run's Pending tab on the two-sided view (spec D15, D-MR3 to D-MR5, D30; decisions 8 and 13): the bucket picker of a left
// row, a sell that needs a bucket, a replace in place, a correction's line, the Edit dialog and Reject.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register(), otherwise a hoisted import binds to the
// real DOM and onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { BUYS, MR_BUYS, MR_SELLS, SELLS, dismiss, mrPendingRoutes, mrPick, mrViewOf, put, reject, resetMrPendingRoutes, run12, tabView } from '../../testing/mrPending';
import { mrReviewKit } from '../../testing/mrReviewKit';
import { withVersion } from '../../testing/pendingView';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPendingReview } = await import('./PendingReview');

const d = React.createElement;
const { h, byId, btn, text, box, clickBox, picker, options, pick, confirmChecked, pressed } = mrReviewKit(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const NEEDS = 'The tracker cannot tell which bucket sold this. Choose the bucket.';

describe("a mean-reversion run's Pending tab on the two-sided view", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const mount = async () => {
    await act(async () => root.render(d(MrPendingReview, { runId: 12, costPpm: 700, onChanged: () => (changed += 1) })));
    await h.flush();
  };

  beforeEach(() => {
    resetMrPendingRoutes();
    changed = 0;
    calls = installFetchStub(mrPendingRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('each left row has its bucket picker; a click on it does not toggle the box', async () => {
    await mount();
    expect(tabView.gets).toBe(1);
    // A run's own tab has no run head.
    expect(byId('mrReviewRun-12')).toBeNull();
    expect(picker('L41').getAttribute('aria-label')).toBe('Bucket: Buy 36 @ $27.38');
    expect(options('L41')).toEqual(['Automatic', 'Add to bucket 2 · 40 sh · Bought $26.00 on 2026-12-01', 'Start bucket 5']);
    expect(options('L44')).toEqual(['Automatic', 'Bucket 1 · 10 sh · Bought $26.00 on 2026-12-01', 'Bucket 4 · 10 sh · Bought $26.00 on 2026-12-01 · Target $30.10 · matches the order']);
    expect(text('mrPendingMatches-L44')).toBe('matches the order');
    expect(text('mrPendingEdited-L42')).toBe('edited');
    // A row that is booked already, and a correction, book nothing of their own: they have no picker.
    expect(byId('mrPendingBucket-L43')).toBeNull();
    expect(byId('mrPendingBucket-C7')).toBeNull();
    expect(box(BUYS, 'L41').checked).toBe(true);
    await act(async () => picker('L41').click());
    expect(box(BUYS, 'L41').checked).toBe(true);
    await pick('L41', '4');
    expect(picker('L41').value).toBe('4');
    expect(box(BUYS, 'L41').checked).toBe(true);
    // An unticked row keeps its picker too, and picking does not tick it.
    expect(box(BUYS, 'L42').checked).toBe(false);
    await pick('L42', '1');
    expect(box(BUYS, 'L42').checked).toBe(false);
    await clickBox(SELLS, 'L44');
    await confirmChecked();
    // A buy's pick says what the page read the bucket as; the unticked row's pick is not sent.
    expect(pressed(calls)[0]![0]!.take).toEqual([{ key: 'L41', bucketIdx: 4, bucketIntent: 'start' }, { key: 'C7' }]);
  });

  it('a ticked sell that needs a bucket keeps Confirm checked disabled and says Choose a bucket until one is picked or the row is unticked', async () => {
    await mount();
    expect(box(SELLS, 'L44').checked).toBe(true);
    expect(btn('mrReviewConfirm').disabled).toBe(true);
    expect(text('mrReviewBlocked')).toBe('Choose a bucket: Sell 10 @ $30.10');
    expect(btn('mrReviewConfirm').getAttribute('aria-describedby')).toBe(elementByTestId('mrReviewBlocked').id);
    expect(text('mrPendingNeedsBucket-L44')).toBe(NEEDS);
    expect(picker('L44').getAttribute('aria-describedby')).toBe(elementByTestId('mrPendingNeedsBucket-L44').id);
    await pick('L44', '3');
    expect(btn('mrReviewConfirm').disabled).toBe(false);
    expect(byId('mrReviewBlocked')).toBeNull();
    expect(byId('mrPendingNeedsBucket-L44')).toBeNull();
    // Back on Automatic it is asked again; unticked, the row holds nothing up.
    await pick('L44', '');
    expect(btn('mrReviewConfirm').disabled).toBe(true);
    await clickBox(SELLS, 'L44');
    expect(btn('mrReviewConfirm').disabled).toBe(false);
    expect(byId('mrPendingNeedsBucket-L44')).toBeNull();
    await clickBox(SELLS, 'L44');
    await pick('L44', '3');
    await confirmChecked();
    // A sell's pick has no intent.
    expect(pressed(calls)[0]![1]!.take).toEqual([{ key: 'L44', bucketIdx: 3 }]);
  });

  it('a replace fixes the picker to "Bucket N, as booked"', async () => {
    await mount();
    // The correction opens ticked on both sides (Updates): it applies to the fill's own bucket.
    expect(text('mrPendingBucketFixed-C7')).toBe('Bucket 4, as booked');
    await pick('L42', '1');
    await clickBox(BUYS, 'L42');
    expect(picker('L42').value).toBe('1');
    await clickBox(BUYS, 'R11');
    expect(byId('mrPendingBucket-L42')).toBeNull();
    expect(text('mrPendingBucketFixed-L42')).toBe('Bucket 3, as booked');
    expect(text(`mrReviewOut-${BUYS}#L42`)).toBe('replaces it in place');
    await clickBox(SELLS, 'L44');
    await confirmChecked();
    // The pick made before the replace is not sent with it.
    expect(pressed(calls)[0]![0]).toMatchObject({ take: [{ key: 'L41' }, { key: 'C7' }, { key: 'L42' }], delete: ['R10', 'R11'] });
    // Without the fill's box the row books a fill of its own again, and its picker is live.
    await clickBox(BUYS, 'R11');
    expect(byId('mrPendingBucketFixed-L42')).toBeNull();
    expect(picker('L42').value).toBe('1');
  });

  it('the picker offers only the buckets of the read', async () => {
    await mount();
    await pick('L41', '4');
    await pick('L42', '1');
    // Read again: bucket 5 has been started since (it is added to now), the group reading the same otherwise.
    const started = mrPick({ mergeable: [{ ...MR_BUYS.lines[0]!.left!.pick!.mergeable[0]! }, { index: 4, shares: 8, buyPrice: '270000', boughtOn: '2026-12-08', target: null, stop: null, matchesOrder: false }] });
    const lines = MR_BUYS.lines.map((l) => (l.left?.pick === undefined ? l : { ...l, left: { ...l.left, pick: started } }));
    tabView.body = mrViewOf({ ...run12, groups: [{ ...MR_BUYS, lines }, MR_SELLS] });
    await h.clickId('mrPendingEdit-41');
    await h.submit();
    expect(tabView.gets).toBe(2);
    expect(options('L41')).toEqual(['Automatic', 'Add to bucket 2 · 40 sh · Bought $26.00 on 2026-12-01', 'Add to bucket 5 · 8 sh · Bought $27.00 on 2026-12-08']);
    // "Start bucket 5" is no choice of this read: the row is back on Automatic. A choice the read still offers stays.
    expect(picker('L41').value).toBe('');
    expect(picker('L42').value).toBe('1');
    await clickBox(SELLS, 'L44');
    await confirmChecked();
    expect(pressed(calls)[0]![0]!.take).toEqual([{ key: 'L41' }, { key: 'C7' }]);
    // A group that reads differently opens again, without its picks.
    tabView.body = mrViewOf({ ...run12, groups: [withVersion({ ...MR_BUYS, lines }, 'ffffffffffffffff'), MR_SELLS] });
    await h.clickId('mrPendingEdit-41');
    await h.submit();
    expect(picker('L42').value).toBe('');
  });

  it("a correction line's boxes are linked and Dismiss posts /api/mr/corrections/:id/dismiss", async () => {
    await mount();
    expect(text(`mrReviewSide-${BUYS}#C7`)).toContain('correction');
    expect(box(BUYS, 'C7').checked).toBe(true);
    expect(box(BUYS, 'R10').checked).toBe(true);
    expect(text(`mrReviewOut-${BUYS}#C7`)).toBe('applies the change');
    await clickBox(BUYS, 'R10');
    expect(box(BUYS, 'C7').checked).toBe(false);
    expect(byId('mrPendingBucketFixed-C7')).toBeNull();
    await clickBox(BUYS, 'C7');
    expect(box(BUYS, 'R10').checked).toBe(true);
    // A correction has Dismiss and no Edit or Reject.
    expect(byId('mrPendingEdit-7')).toBeNull();
    expect(byId('mrPendingReject-7')).toBeNull();
    expect(btn('mrPendingDismiss-7').getAttribute('aria-label')).toBe('Dismiss: Buy 40 @ $27.10');
    tabView.body = mrViewOf({ ...run12, groups: [{ ...MR_BUYS, version: '1111111111111111', lines: MR_BUYS.lines.filter((l) => l.left?.key !== 'C7') }, MR_SELLS] });
    await h.clickId('mrPendingDismiss-7');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/mr/corrections/7/dismiss', body: {} }]);
    expect(tabView.gets).toBe(2);
    expect(changed).toBe(1);
    expect(byId('mrPendingDismiss-7')).toBeNull();
    // A correction handled elsewhere meanwhile says so, and the view is read again.
    tabView.body = mrViewOf(run12);
    await h.clickId('mrPendingEdit-41');
    await h.submit();
    dismiss.status = 409;
    dismiss.json = { error: 'correction-not-open' };
    await h.clickId('mrPendingDismiss-7');
    expect(text('mrPendingPanelError')).toBe('Already handled');
    expect(tabView.gets).toBe(4);
  });

  it('Edit opens the dialog with the screenshot beside the fields; Save PUTs /api/mr/pending/:id and the view is read again', async () => {
    await mount();
    await h.clickId('mrPendingEdit-42');
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('h3')?.textContent).toBe('Edit waiting fill · SOXL');
    expect(elementByTestId('mrPendingShot').querySelector('img')!.getAttribute('src')).toBe('/api/captures/9/image');
    expect(dialog.contains(elementByTestId('mrPendingShot'))).toBe(true);
    expect((elementByTestId('mrPendingSideSelect') as HTMLSelectElement).value).toBe('buy');
    expect(['mrPendingSharesInput', 'mrPendingPriceInput', 'mrPendingFeeInput', 'mrPendingDateInput'].map(h.value)).toEqual(['30', '27.1000', '', '2026-12-08']);
    // A click on a row link is no tick of the row's box.
    expect(box(BUYS, 'L42').checked).toBe(false);
    await h.type('mrPendingSharesInput', '31');
    await h.type('mrPendingPriceInput', '27.1234');
    await h.type('mrPendingFeeInput', '0.33');
    await h.type('mrPendingDateInput', '2026-12-09');
    await h.choose('mrPendingSideSelect', 'sell');
    await h.submit();
    expect([...calls]).toEqual([{ method: 'PUT', url: '/api/mr/pending/42', body: { side: 'sell', shares: 31, price: '27.1234', fee: '0.33', filledOn: '2026-12-09' } }]);
    expect(h.dialogOpen()).toBe(false);
    expect(tabView.gets).toBe(2);
    expect(changed).toBe(1);
    // A row that was decided meanwhile closes the dialog with the reason, and the view is read again.
    put.status = 409;
    put.json = { error: 'not-pending' };
    await h.clickId('mrPendingEdit-41');
    await h.submit();
    expect(h.dialogOpen()).toBe(false);
    expect(text('mrPendingPanelError')).toBe('This fill is no longer waiting: it was already confirmed or rejected.');
    expect(tabView.gets).toBe(3);
  });

  it('there are no inline value fields and no "Use the auto fee?" prompt; an empty fee saves null', async () => {
    await mount();
    const view = elementByTestId('mrReview');
    expect(view.querySelectorAll('input:not([type="checkbox"])')).toHaveLength(0);
    expect(view.querySelector('table')).toBeNull();
    expect(h.findButton('Confirm')).toBeUndefined();
    // Row 42 has no fee: the dialog shows the automatic one at the run's cost, and saving the empty field stores none.
    await h.clickId('mrPendingEdit-42');
    expect((elementByTestId('mrPendingFeeInput') as HTMLInputElement).placeholder).toBe('auto $0.57');
    await h.submit();
    expect(document.body.textContent).not.toContain('Use the auto fee?');
    expect([...calls]).toEqual([{ method: 'PUT', url: '/api/mr/pending/42', body: { side: 'buy', shares: 30, price: '27.1000', fee: null, filledOn: '2026-12-08' } }]);
    expect(h.dialogOpen()).toBe(false);
    // A value the server would refuse stays in the dialog and sends nothing.
    calls.reset();
    await h.clickId('mrPendingEdit-42');
    await h.type('mrPendingSharesInput', '0');
    await h.submitForm();
    expect(h.errorText()).toBe('Enter at least 1 share.');
    expect(calls).toHaveLength(0);
  });

  it('Reject keeps the keep question', async () => {
    await mount();
    await h.clickId('mrPendingReject-41');
    expect(document.querySelector('[role="dialog"] h3')?.textContent).toBe('Rejecting this fill');
    expect(calls).toHaveLength(0);
    await h.click('Keep for review');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/mr/pending/41/reject', body: { keepImage: true } }]);
    expect(tabView.gets).toBe(2);
    expect(changed).toBe(1);
    calls.reset();
    await h.clickId('mrPendingReject-42');
    await h.click("Don't keep");
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/mr/pending/42/reject', body: {} }]);
    // Closing the question sends nothing; a row decided elsewhere says so.
    calls.reset();
    await h.clickId('mrPendingReject-44');
    await h.pressEscape();
    expect(calls).toHaveLength(0);
    reject.status = 409;
    reject.json = { error: 'not-pending' };
    await h.clickId('mrPendingReject-44');
    await h.click("Don't keep");
    expect(text('mrPendingPanelError')).toBe('Already handled');
  });
});
