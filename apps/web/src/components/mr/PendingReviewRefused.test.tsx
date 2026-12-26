// What a refusal leaves on MR's pending review (spec D14, D20, D-MR3, D-MR4): a sell the write could not place is asked for a bucket, a
// refused day keeps its ticks but its picks only while the group reads the same, and a refused body or edit is worded.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register() (see PendingReview.test.tsx).
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import en from '../../i18n/en.json';
import ko from '../../i18n/ko.json';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { BUYS, MR_BUYS, MR_SELLS, SELLS, mrPendingRoutes, mrViewOf, press12, put, resetMrPendingRoutes, run12, tabView } from '../../testing/mrPending';
import { mrReviewKit } from '../../testing/mrReviewKit';
import { dayResult } from '../../testing/pendingReviewPage';
import { withVersion } from '../../testing/pendingView';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPendingReview } = await import('./PendingReview');

const { h, btn, text, box, clickBox, picker, pick, confirmChecked } = mrReviewKit(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const NEEDS = 'The tracker cannot tell which bucket sold this. Choose the bucket.';

describe("a refused press on a mean-reversion run's Pending tab", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async () => {
    await act(async () => root.render(React.createElement(MrPendingReview, { runId: 12, costPpm: 700 })));
    await h.flush();
  };

  beforeEach(() => {
    resetMrPendingRoutes();
    installFetchStub(mrPendingRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a sell the press refused choose-bucket is asked for a bucket too, though the read did not flag it', async () => {
    const quiet = { ...MR_SELLS, lines: MR_SELLS.lines.map((l) => ({ ...l, left: { ...l.left!, tags: [], pick: { ...l.left!.pick!, needsBucket: false } } })) };
    tabView.body = mrViewOf({ ...run12, groups: [quiet] });
    press12.json = { days: [dayResult('2026-12-09', [SELLS], 'refused', { refused: [{ key: 'L44', error: 'choose-bucket' }], error: 'choose-bucket' })], ask: null };
    await mount();
    expect(btn('mrReviewConfirm').disabled).toBe(false);
    await confirmChecked();
    expect(text(`mrReviewError-${SELLS}#L44`)).toBe('The tracker cannot tell which bucket sold this — choose the bucket.');
    expect(box(SELLS, 'L44').checked).toBe(true);
    expect(btn('mrReviewConfirm').disabled).toBe(true);
    expect(text('mrPendingNeedsBucket-L44')).toBe(NEEDS);
    await pick('L44', '0');
    expect(btn('mrReviewConfirm').disabled).toBe(false);
  });

  it('a run refused as a whole for its body is worded as the press words it, not as the fill dialog does', async () => {
    Object.assign(press12, { status: 422, json: { error: 'invalid-body' } });
    await mount();
    await pick('L44', '3');
    await confirmChecked();
    expect(text('confirmCheckedRunError-12')).toBe(en['pendingErr.invalid-body']);
    expect(text('confirmCheckedRunError-12')).not.toBe(en['fillErr.invalid-body']);
  });

  it('a value the server refuses in the edit dialog is worded, whichever field it is', async () => {
    await mount();
    const words: Record<string, string> = {
      'invalid-side': 'Choose buy or sell.',
      'invalid-shares': 'Enter a whole number of shares above 0.',
      'invalid-price': 'Enter a price above $0 with at most 4 decimals.',
      'invalid-fee': 'Enter a fee of $0 or more.',
      'invalid-date': 'Enter the date as YYYY-MM-DD.',
    };
    await h.clickId('mrPendingEdit-41');
    for (const [code, sentence] of Object.entries(words)) {
      Object.assign(put, { status: 422, json: { error: code } });
      await h.submit();
      // A refusal wrote nothing: the dialog stays open with the reason.
      expect(h.dialogOpen()).toBe(true);
      expect(h.errorText()).toBe(sentence);
      expect(ko[`pendingView.mr.editErr.${code}` as keyof typeof ko]).toBeDefined();
    }
  });

  it('a refused day keeps its ticks, and its picks only while the group reads the same', async () => {
    press12.json = { days: [dayResult('2026-12-08', [BUYS], 'refused', { refused: [{ key: 'L41', error: 'bucket-changed' }], error: 'bucket-changed' })], ask: null };
    await mount();
    await pick('L41', '4');
    await clickBox(BUYS, 'R10');
    await clickBox(SELLS, 'L44');
    await confirmChecked();
    // A refused line names no bucket number: the pick is still on the row.
    expect(text(`mrReviewError-${BUYS}#L41`)).toBe('The bucket changed since this page was read. Pick the bucket again.');
    expect(box(BUYS, 'L41').checked).toBe(true);
    expect(picker('L41').value).toBe('4');
    // The day reads differently on a later read: the ticks stay as they were left (the correction is not ticked again), the pick goes.
    tabView.body = mrViewOf({ ...run12, groups: [withVersion(MR_BUYS, 'ffffffffffffffff'), MR_SELLS] });
    await h.clickId('mrPendingEdit-42');
    await h.submit();
    expect(box(BUYS, 'L41').checked).toBe(true);
    expect(box(BUYS, 'C7').checked).toBe(false);
    expect(picker('L41').value).toBe('');
  });
});
