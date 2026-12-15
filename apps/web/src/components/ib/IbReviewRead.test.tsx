// The IB Pending tab when its view is empty or cannot be read, and when a request of the view fails as a whole (spec D20, D21).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import en from '../../i18n/en.json';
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

  it('a failed reject is worded in the panel and the view is read again', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [{ ...MAIN, hasImage: false }]);
    Object.assign(tab.tab.reject, { status: 409, json: { error: 'ib-not-pending' } });
    const before = tab.tab.view.gets;
    await h.clickId('ibPendingReject-41');
    expect(text('ibPendingPanelError')).toBe(en['ibErr.ib-not-pending']);
    expect(tab.tab.view.gets).toBe(before + 1);
  });
});
