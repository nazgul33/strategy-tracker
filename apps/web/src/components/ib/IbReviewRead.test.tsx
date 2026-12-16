// The IB Pending tab when its view is empty or cannot be read, and when a request of the view fails as a whole (spec D20, D21).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import en from '../../i18n/en.json';
import { IB_RUN } from '../../testing/ib';
import { IB_DAY_FILLED, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL, setIbTab } from '../../testing/ibPending';
import { ibReviewTab } from '../../testing/ibReviewTab';

GlobalRegistrator.register();

const tab = await ibReviewTab();
const { h, start, stop, mount, query, text, box, ids, click, confirmChecked } = tab;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const D07 = '2026-12-07';
const MAIN = IB_PENDING_BY_LABEL['as-expected'];

describe('the IB Pending tab: an empty view, a failed read and a failed request', () => {
  beforeEach(() => start());
  afterEach(stop);

  it('with nothing assumed and nothing waiting the view says so', async () => {
    await mount(ibAssumedDetail([]));
    expect(text('ibReviewEmpty')).toBe('Nothing is waiting for review.');
    expect(query('ibFilledAsAssumed')).toBeNull();
  });

  it('says so, with Retry, when the view cannot be read, and shows it after a retry', async () => {
    setIbTab([IB_DAY_FILLED]);
    tab.tab.view.status = 500;
    tab.tab.view.body = { error: 'boom' };
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('The server had a problem (boom). Try again; if it keeps failing, check the server log.');
    expect(query('ibReview')).toBeNull();
    // What stays above the view does not wait for it.
    expect(query('ibFilledAsAssumed')).not.toBeNull();
    tab.tab.view.status = 200;
    setIbTab([IB_DAY_FILLED]);
    await h.click('Retry');
    expect(ids(/^ibReviewGroup-/)).toEqual([`ibReviewGroup-5-${D07}`]);
    await click(box(D07, 'A2'));
    expect(box(D07, 'A2').checked).toBe(true);
  });

  it('a run refused as a whole is worded on the result, and a failure in doubt says some of it may have been booked', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [MAIN]);
    Object.assign(tab.tab.press, { status: 422, answers: [{ error: 'invalid-body' }] });
    await confirmChecked();
    expect(text('confirmCheckedRunError-5')).toBe(en['pendingErr.invalid-body']);
    Object.assign(tab.tab.press, { status: 500, answers: [{ error: 'boom' }] });
    await confirmChecked();
    expect(text('confirmCheckedRunError-5')).toBe('The server had a problem (boom). Try again; if it keeps failing, check the server log. Some of it may have been booked.');
  });

  it('the popup of a press that did not write everything outlives the re-read of the view, the run read again and a closed run', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [MAIN]);
    Object.assign(tab.tab.press, { status: 500, answers: [{ error: 'boom' }] });
    await confirmChecked();
    // The press read the view again and had the page read the run again; the popup is open over both.
    expect(tab.tab.view.gets).toBe(2);
    expect(tab.state.changed).toBe(1);
    const words = text('confirmCheckedRunError-5');
    expect(words).toContain('Some of it may have been booked.');
    expect(text('confirmCheckedAlertRunError-5')).toBe(words);
    // The run the page read lands: the tab is drawn over it in place.
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(tab.tab.view.gets).toBe(2);
    expect(text('confirmCheckedAlertRunError-5')).toBe(words);
    // The run is read again for a reason of the page's own, closed now (a cycle end closed it): the view is read again, the popup stays.
    await mount(ibAssumedDetail([IB_DAY_FILLED], { run: { ...IB_RUN, status: 'closed' } }), null);
    expect(tab.tab.view.gets).toBe(3);
    expect(text('confirmCheckedAlertRunError-5')).toBe(words);
    await h.clickId('confirmCheckedAlertOk');
    expect(query('confirmCheckedAlert')).toBeNull();
    expect(text('confirmCheckedRunError-5')).toBe(words);
  });

  it('reads the view again when the page reads the run again for another reason, and not a second time after an action of its own', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [{ ...MAIN, hasImage: false }]);
    expect(tab.tab.view.gets).toBe(1);
    // The run the page was reading as it opened the tab lands beside the view's first read: no second read.
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(tab.tab.view.gets).toBe(1);
    // The same run, read again by the page for a reason of its own (new settings, a pause): what waits may have changed too.
    setIbTab([IB_DAY_FILLED], [{ ...MAIN, hasImage: false }, { ...IB_PENDING_BY_LABEL['not-expected'], hasImage: false }]);
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(tab.tab.view.gets).toBe(2);
    expect(query('ibPendingReject-44')).not.toBeNull();
    // A reject reads the view itself and has the page read the run: that run, when it lands, starts no second read.
    setIbTab([IB_DAY_FILLED], [{ ...MAIN, hasImage: false }]);
    await h.clickId('ibPendingReject-44');
    expect(tab.tab.view.gets).toBe(3);
    expect(tab.state.changed).toBe(1);
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(tab.tab.view.gets).toBe(3);
    // The next read of the run by the page is again one of its own.
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(tab.tab.view.gets).toBe(4);
  });

  it('a list of the waiting rows that cannot be read leaves the view up: Edit is off and says why, until a retry reads it', async () => {
    setIbTab([IB_DAY_FILLED], [MAIN]);
    Object.assign(tab.tab.list, { status: 500, body: { error: 'boom' } });
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(ids(/^ibReviewGroup-/)).toEqual([`ibReviewGroup-5-${D07}`]);
    const note = query('ibPendingListFailed')!;
    expect(note.textContent).toContain('The details of the waiting rows could not be read: Edit is off, and the order notes and warnings (such as "this order was not placed") are missing until they are.');
    const edit = query('ibPendingEdit-41') as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(document.getElementById(edit.getAttribute('aria-describedby')!)!.textContent).toBe('The details of the waiting rows could not be read: Edit is off, and the order notes and warnings (such as "this order was not placed") are missing until they are.');
    // Everything else of the view works: a tick, Reject, the press.
    expect((query('ibPendingReject-41') as HTMLButtonElement).disabled).toBe(false);
    expect(box(D07, 'L41').checked).toBe(true);
    await click(box(D07, 'L41'));
    expect(box(D07, 'L41').checked).toBe(false);
    expect((query('ibReviewConfirm') as HTMLButtonElement).disabled).toBe(true);
    tab.tab.list.status = 200;
    setIbTab([IB_DAY_FILLED], [MAIN]);
    await h.click('Retry', note);
    expect(query('ibPendingListFailed')).toBeNull();
    expect((query('ibPendingEdit-41') as HTMLButtonElement).disabled).toBe(false);
    expect(query('ibPendingEdit-41')!.getAttribute('aria-describedby')).toBeNull();
  });

  it('Edit on a row the list no longer has says why it did not open, and the view is read again', async () => {
    setIbTab([IB_DAY_FILLED], [MAIN]);
    tab.tab.list.body = [];
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    setIbTab([IB_DAY_FILLED], []);
    await h.clickId('ibPendingEdit-41');
    expect(h.dialogOpen()).toBe(false);
    expect(text('ibPendingPanelError')).toBe(en['ibErr.ib-not-pending']);
    expect(tab.tab.view.gets).toBe(2);
    expect(query('ibPendingEdit-41')).toBeNull();
  });

  it('a failed reject is worded in the panel and the view is read again', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [{ ...MAIN, hasImage: false }]);
    Object.assign(tab.tab.reject, { status: 409, json: { error: 'ib-not-pending' } });
    const before = tab.tab.view.gets;
    await h.clickId('ibPendingReject-41');
    expect(text('ibPendingPanelError')).toBe(en['ibErr.ib-not-pending']);
    expect(tab.tab.view.gets).toBe(before + 1);
  });
});
