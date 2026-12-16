// The VR Pending tab and the VR Pending page on the two-sided view (spec D28, D30, D31): the row links, the press, the run heads, a closed
// run, the lists under the view and VR's words for a refusal.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { dayResult } from '../../testing/pendingReviewPage';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING, VR_REJECTED } from '../../testing/vr';
import { list, press5, press7, resetVrPendingRoutes, run5, run6, run7, VR_PRESSED, VR_REVIEW, view7, vrPendingRoutes, vrViewOf } from '../../testing/vrPending';
import { press, put, reject, resetVrTabRoutes, view, vrTabRoutes } from '../../testing/vrPendingStale';
import en from '../../i18n/en.json';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPanel } = await import('./VrPendingPanel');
const { VrPendingPage } = await import('../../pages/VrPending');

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

const BUY = '2026-12-08:buy';
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
const box = (group: string, key: string) => elementByTestId(`vrReviewBox-${group}#${key}`) as HTMLInputElement;
const text = (id: string) => elementByTestId(id).textContent;
const ids = (pattern: RegExp) => [...document.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')!).filter((id) => pattern.test(id));

describe('the VR Pending tab on the two-sided view', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;
  let rejectedReads = 0;

  const mount = async (props: { closed?: boolean; ticker?: string; refreshKey?: number } = {}) => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1), ...props })));
    await h.flush();
  };

  beforeEach(() => {
    resetVrTabRoutes();
    changed = 0;
    rejectedReads = 0;
    calls = installFetchStub([
      { url: '/pending/rejected', get json() { rejectedReads += 1; return VR_REJECTED; } },
      ...vrTabRoutes,
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the VR Pending tab shows the view with Edit and Reject row links and no Confirm all or per-row Confirm', async () => {
    await mount({ ticker: 'TQQQ' });
    expect(byId('vrPendingPanel')!.getAttribute('data-run-id')).toBe('5');
    expect(byId('vrReview')).not.toBeNull();
    expect(ids(/^vrReviewGroup-/)).toEqual(['vrReviewGroup-5-2026-12-08:buy', 'vrReviewGroup-5-2026-12-09:sell', 'vrReviewGroup-5-2026-12-10:buy']);
    expect(text(`vrReviewGroupHead-5-${BUY}`)).toBe('Buy TQQQ · Tue 2026-12-08');
    // A run's own tab has no run head.
    expect(byId('vrReviewRun-5')).toBeNull();
    for (const id of [31, 32, 33, 34]) {
      expect(btn(`vrPendingEdit-${id}`).textContent).toBe('Edit');
      expect(btn(`vrPendingReject-${id}`).textContent).toBe('Reject');
      expect(byId(`vrPendingConfirm-${id}`)).toBeNull();
    }
    expect(btn('vrPendingEdit-31').getAttribute('aria-label')).toBe('Edit: Buy 3 @ $44.39 on 2026-12-08');
    expect(btn('vrPendingReject-33').getAttribute('aria-label')).toBe('Reject: Sell 2 @ $61.10 on 2026-12-09');
    expect(byId('vrPendingConfirmAll')).toBeNull();
    expect(h.findButton('Confirm all')).toBeUndefined();
    expect(btn('vrReviewConfirm').textContent).toBe('Confirm checked (1)');
    // The view opens with New on: the plain row is ticked, the marked, the undated and the future one are not.
    expect(box(BUY, 'L31').checked).toBe(true);
    expect(box(BUY, 'L32').checked).toBe(false);
    expect(box('2026-12-09:sell', 'L33').checked).toBe(false);
    expect(box('2026-12-10:buy', 'L34').disabled).toBe(true);
  });

  it('Edit opens VrPendingDialog and after Save the view is read again', async () => {
    await mount();
    await h.clickId('vrPendingEdit-32');
    expect(h.dialogOpen()).toBe(true);
    expect(document.querySelector('[role="dialog"] h3')?.textContent).toBe('Edit waiting fill');
    expect(h.value('vrPendingPriceInput')).toBe('44.4000');
    expect(h.value('vrPendingFeeInput')).toBe('0.09');
    // A click on a row link is no tick of the row's box.
    expect(box(BUY, 'L32').checked).toBe(false);
    const before = view.gets;
    await h.submit();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['PUT', '/api/vr/runs/5/pending/32']]);
    expect(h.dialogOpen()).toBe(false);
    expect(view.gets).toBe(before + 1);
    expect(changed).toBe(1);
  });

  it('Reject asks the keep question for an edited row with a stored screenshot', async () => {
    const edited = { ...VR_PENDING[1]!, edited: true, dupPrice: null, dupOf: null };
    const gone = { ...VR_PENDING[0]!, id: 37, hasImage: false };
    view.body = vrViewOf([gone, edited]);
    await mount();
    await h.clickId('vrPendingReject-32');
    expect(document.querySelector('[role="dialog"] h3')?.textContent).toBe('Rejecting this fill');
    expect(calls).toHaveLength(0);
    view.body = vrViewOf([gone]);
    const before = view.gets;
    await h.click('Keep for review');
    expect(h.dialogOpen()).toBe(false);
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/32/reject', body: { keepImage: true } }]);
    expect(view.gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(byId('vrPendingReject-32')).toBeNull();
    // A row whose screenshot is gone has nothing to keep: it is rejected at once.
    calls.reset();
    await h.clickId('vrPendingReject-37');
    expect(h.dialogOpen()).toBe(false);
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/37/reject', body: {} }]);
  });

  it('Confirm checked posts the body of the ticked groups and the same-line groups and shows the result per day', async () => {
    view.body = VR_REVIEW;
    press.json = VR_PRESSED;
    await mount();
    // New and Updates are on: the new row, both boxes of the update line; the marked row waits for a hand tick.
    expect(box(BUY, 'L31').checked).toBe(true);
    expect(box(BUY, 'L32').checked).toBe(true);
    expect(box(BUY, 'R12').checked).toBe(true);
    expect(box('2026-12-10:buy', 'L34').checked).toBe(false);
    expect(btn('vrReviewConfirm').textContent).toBe('Confirm checked (3)');
    const before = view.gets;
    view.body = { today: VR_REVIEW.today, groups: [VR_REVIEW.groups[2]!] };
    await h.confirmChecked();
    expect([...calls]).toEqual([
      {
        method: 'POST',
        url: '/api/vr/runs/5/pending/confirm-checked',
        body: {
          groups: [
            { day: '2026-12-08', side: 'buy', version: 'a1b2c3d4e5f60718', take: [{ key: 'L31' }, { key: 'L32' }], delete: ['R12'], settle: null, keep: [] },
            { day: '2026-12-09', side: 'sell', version: 'b2c3d4e5f6071829', take: [], delete: [], settle: null, keep: [] },
          ],
        },
      },
    ]);
    expect(text('confirmCheckedDay-5-2026-12-08')).toBe('2026-12-08: Done · 2 booked · 1 deleted');
    expect(text('confirmCheckedDay-5-2026-12-09')).toBe('2026-12-09: Done · 1 cleared');
    expect(view.gets).toBe(before + 1);
    expect(ids(/^vrReviewGroup-/)).toEqual(['vrReviewGroup-5-2026-12-10:buy']);
    // The run page reads its books once the press is over.
    expect(changed).toBe(1);
  });

  it('a closed run: boxes greyed run-closed, only Reject stays', async () => {
    view.body = vrViewOf(VR_PENDING, 5, { closed: true });
    await mount({ closed: true });
    for (const [group, key] of [[BUY, 'L31'], [BUY, 'L32'], ['2026-12-09:sell', 'L33'], ['2026-12-10:buy', 'L34']] as const) {
      expect(box(group, key).disabled).toBe(true);
      expect(box(group, key).checked).toBe(false);
      expect(text(`vrReviewWhy-${group}#${key}`)).toBe('this run is closed');
    }
    expect(btn('vrReviewConfirm').disabled).toBe(true);
    for (const id of [31, 32, 33, 34]) {
      expect(byId(`vrPendingEdit-${id}`)).toBeNull();
      expect(byId(`vrPendingConfirm-${id}`)).toBeNull();
      expect(btn(`vrPendingReject-${id}`).disabled).toBe(false);
    }
    // Row 33 has no stored screenshot, so its reject asks nothing.
    await h.clickId('vrPendingReject-33');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/33/reject', body: {} }]);
  });

  it('the Rejected and Set aside lists stay under the view', async () => {
    await mount();
    const order = ids(/^(vrReview|vrRejectedToggle|vrSetAsideToggle)$/);
    expect(order).toEqual(['vrReview', 'vrRejectedToggle', 'vrSetAsideToggle']);
    expect(rejectedReads).toBe(0);
    await h.clickId('vrRejectedToggle');
    expect(rejectedReads).toBe(1);
    expect(btn('vrRestore-41').textContent).toBe('Back to waiting');
    // A read of the view reads an open list again: a row rejected a moment ago is in it.
    view.body = vrViewOf(VR_PENDING.filter((r) => r.id !== 33));
    await h.clickId('vrPendingReject-33');
    expect(rejectedReads).toBe(2);
    // With nothing waiting the lists are still there.
    view.body = vrViewOf([]);
    await h.clickId('vrPendingReject-31');
    await h.click("Don't keep");
    expect(text('vrReviewEmpty')).toBe('Nothing is waiting for review.');
    expect(byId('vrRejectedToggle')).not.toBeNull();
    expect(byId('vrSetAsideToggle')).not.toBeNull();
  });

  it('a VR error code is worded with its vrErr key on its line', async () => {
    press.json = {
      days: [
        dayResult('2026-12-08', [BUY], 'refused', {
          error: 'vr-negative-shares',
          refused: [{ key: 'L31', error: 'vr-negative-shares' }, { key: 'L32', error: 'pending-day-held', by: 'L31' }],
        }),
      ],
      ask: null,
    };
    await mount();
    await act(async () => box(BUY, 'L32').click());
    await h.confirmChecked();
    expect(text(`vrReviewError-${BUY}#L31`)).toBe(en['vrErr.vr-negative-shares']);
    expect(elementByTestId(`vrReviewError-${BUY}#L31`).getAttribute('role')).toBe('alert');
    expect(text(`vrReviewHeld-${BUY}#L32`)).toBe('not written: Buy 3 @ $44.39 of the same day was refused (a day goes through whole)');
    expect(text('confirmCheckedDay-5-2026-12-08')).toBe(`2026-12-08: Refused · ${en['vrErr.vr-negative-shares']}`);
    // The refused day keeps its ticks.
    expect(box(BUY, 'L31').checked).toBe(true);
    expect(box(BUY, 'L32').checked).toBe(true);
  });

  it('a run refused as a whole is worded on the result, and nothing is said to be in doubt', async () => {
    press.status = 409;
    press.json = { error: 'run-closed' };
    await mount();
    await h.confirmChecked();
    expect(text('confirmCheckedRunError-5')).toBe(en['fillErr.run-closed']);
  });

  it('the popup of a press that did not write everything outlives the re-read of the view, the run read again and a closed run', async () => {
    press.status = 409;
    press.json = { error: 'run-closed' };
    await mount();
    await h.confirmChecked();
    // The press read the view again and told the page, which reads the run again; the popup is open over both.
    expect(view.gets).toBe(2);
    expect(changed).toBe(1);
    expect(text('confirmCheckedAlertRunError-5')).toBe(en['fillErr.run-closed']);
    expect(byId('confirmCheckedAlert')!.closest('[role="alertdialog"]')).not.toBeNull();
    // The run the page read is closed now, and a read of the page's own lands: the tab is drawn again in place, the popup with it.
    await mount({ closed: true, refreshKey: 1 });
    expect(view.gets).toBe(3);
    expect(text('confirmCheckedAlertRunError-5')).toBe(en['fillErr.run-closed']);
    await h.clickId('confirmCheckedAlertOk');
    expect(byId('confirmCheckedAlert')).toBeNull();
    expect(text('confirmCheckedRunError-5')).toBe(en['fillErr.run-closed']);
  });
});

describe('the VR Pending page on the two-sided view', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  beforeEach(() => {
    resetVrPendingRoutes();
    calls = installFetchStub(vrPendingRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('the VR Pending page shows a run head per run and presses each run in run order', async () => {
    // The run list is not in id order; the view is.
    list.body = [run7, run6, run5];
    await act(async () => root.render(d(VrPendingPage)));
    await h.flush();
    expect(ids(/^vrReview(Run|Group)-/)).toEqual(['vrReviewRun-5', `vrReviewGroup-5-${BUY}`, 'vrReviewRun-7', 'vrReviewGroup-7-2026-12-09:sell']);
    expect(text('vrReviewRunTitle-5')).toBe('VR run #5 · TQQQ');
    expect(text('vrReviewRunTitle-7')).toBe('VR run #7 · SOXL');
    expect(text('vrReviewRunCount-5')).toBe('1 group waiting');
    const link = elementByTestId('vrReviewRun-5').querySelector('a')!;
    expect(link.getAttribute('href')).toBe('#/vr/5');
    expect(link.textContent).toBe('TQQQ lump sum');
    expect(elementByTestId('vrReviewRun-7').querySelector('a')!.getAttribute('href')).toBe('#/vr/7');
    expect(text(`vrReviewGroupHead-5-${BUY}`)).toBe('Buy TQQQ · Tue 2026-12-08');
    // Run 7's row has no date read: it is ticked by hand.
    await act(async () => box('2026-12-09:sell', 'L33').click());
    press5.json = { days: [dayResult('2026-12-08', [BUY], 'done', { booked: 1 })], ask: null };
    press7.json = { days: [dayResult('2026-12-09', ['2026-12-09:sell'], 'done', { booked: 1 })], ask: null };
    await h.confirmChecked();
    expect(calls.map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/confirm-checked', '/api/vr/runs/7/pending/confirm-checked']);
    expect((calls[1]!.body as { groups: { take: unknown[] }[] }).groups[0]!.take).toEqual([{ key: 'L33' }]);
    expect(text('confirmCheckedDay-5-2026-12-08')).toBe('VR run #5 · 2026-12-08: Done · 1 booked');
    expect(text('confirmCheckedDay-7-2026-12-09')).toBe('VR run #7 · 2026-12-09: Done · 1 booked');
  });

  it('a closed run on the VR Pending page has its boxes greyed, and the press is sent for the open run only', async () => {
    list.body = [{ ...run7, status: 'closed' }, run5];
    view7.body = vrViewOf([VR_PENDING[2]!], 7, { closed: true });
    await act(async () => root.render(d(VrPendingPage)));
    await h.flush();
    expect(ids(/^vrReview(Run|Group)-/)).toEqual(['vrReviewRun-5', `vrReviewGroup-5-${BUY}`, 'vrReviewRun-7', 'vrReviewGroup-7-2026-12-09:sell']);
    expect(box('2026-12-09:sell', 'L33').disabled).toBe(true);
    await act(async () => box('2026-12-09:sell', 'L33').click());
    expect(box('2026-12-09:sell', 'L33').checked).toBe(false);
    expect(box(BUY, 'L31').checked).toBe(true);
    press5.json = { days: [dayResult('2026-12-08', [BUY], 'done', { booked: 1 })], ask: null };
    await h.confirmChecked();
    expect(calls.map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/confirm-checked']);
    expect(text('confirmCheckedDay-5-2026-12-08')).toBe('VR run #5 · 2026-12-08: Done · 1 booked');
  });
});
