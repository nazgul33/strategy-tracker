// The IB Pending tab on the two-sided view (spec D-IB8, D28, D30, D31): what stays above the view, the assumed days and the waiting rows as
// groups, their notes and links, and what a press sends and says.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbAssumedRowDto, IbLastSettleDto } from '../../api.ib.types';
import en from '../../i18n/en.json';
import { IB_CYCLE, IB_RUN, ibPlan } from '../../testing/ib';
import { CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT } from '../../testing/ibCycleEnd';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET, IB_ROW_UNCERTAIN, ibAssumedDetail } from '../../testing/ibAssumed';
import { ibEarly } from '../../testing/ibEarly';
import { IB_PENDING_BY_LABEL, IB_PENDING_CLOSED, IB_PENDING_EDITED, IB_PENDING_FUTURE, IB_PENDING_MARKED, IB_PENDING_UNDATED, setIbTab } from '../../testing/ibPending';
import { ibReviewTab } from '../../testing/ibReviewTab';
import { dayResult } from '../../testing/pendingReviewPage';

GlobalRegistrator.register();

const tab = await ibReviewTab();
const { h, state, start, stop, mount, query, btn, text, box, ids, click, confirmChecked, presses } = tab;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const [D07, D08, D09] = ['2026-12-07', '2026-12-08', '2026-12-09'];
const MAIN = IB_PENDING_BY_LABEL['as-expected'];
/** 2026-12-09 with a high under the take-profit's limit: the close says no order filled. */
const DAY_NOTHING: IbAssumedDayDto = { ...IB_DAY_QUIET, high: '700000' };
/** 2026-12-09 as the finished day whose close is not stored yet. */
const UNCERTAIN_MAIN: IbAssumedRowDto = { ...IB_ROW_UNCERTAIN, side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3 };
const DAY_PENDING: IbAssumedDayDto = { date: D09, close: null, high: null, flag: null, open: true, rows: [UNCERTAIN_MAIN, IB_ROW_UNCERTAIN], book: [UNCERTAIN_MAIN, IB_ROW_UNCERTAIN] };
const LAST: IbLastSettleDto = { id: 12, how: 'manual', days: ['2026-12-06'], fills: 1, at: '2026-12-09T14:35:00.000Z', undoable: true, blockedBy: null };
const book = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], orders: 'sent' } as unknown };
const versionOf = (day: string) => (tab.tab.view.body as { groups: { day: string; version: string }[] }).groups.find((g) => g.day === day)!.version;

describe('the IB Pending tab on the two-sided view', () => {
  beforeEach(() => start([book]));
  afterEach(stop);

  it('the IB Pending tab shows the view under the assume_from line, the not-counted-yet line with Edit and book, the early take-profit line, the settle result and Undo', async () => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], {
      run: { ...IB_RUN, assumeFrom: D07 },
      cycle: { ...IB_CYCLE, startDate: '2026-12-01' },
      plan: ibPlan({ date: '2026-12-10', assumedDays: [IB_DAY_FILLED], notCountedYet: D09, closePendingDay: DAY_PENDING, early: [ibEarly({ date: '2026-12-10' })] }),
      lastSettle: LAST,
    });
    // The view lists the day not counted yet as a group too.
    setIbTab([IB_DAY_FILLED, DAY_PENDING], [], { notCountedYet: D09 });
    await mount(detail, null);
    expect(query('ibPendingPanel')!.getAttribute('data-run-id')).toBe('5');
    expect(ids(/^(ibAssumedFrom|ibNotCountedYet|ibEarlyPending-.*|ibSettleUndoLine|ibReview)$/)).toEqual([
      'ibAssumedFrom', 'ibNotCountedYet', 'ibEarlyPending-2026-12-10', 'ibSettleUndoLine', 'ibReview',
    ]);
    expect(text('ibAssumedFrom')).toBe('Unbooked days are assumed from 2026-12-07 on. Earlier days of this cycle are booked by hand.');
    expect(text('ibNotCountedYet')).toContain("The close of 2026-12-09 is not stored yet, so that day's fills are not counted yet.");
    // That day's "Edit and book" is in its line above the view, and nowhere else.
    expect(query('ibNotCountedYet')!.contains(btn(`ibEditAndBook-${D09}`))).toBe(true);
    expect(document.querySelectorAll(`[data-testid="ibEditAndBook-${D09}"]`)).toHaveLength(1);
    expect(ids(/^ibReviewGroup-/)).toEqual([`ibReviewGroup-5-${D07}`, `ibReviewGroup-5-${D09}`]);
    expect(text(`ibReviewDay-5-${D09}`)).toBe('close not stored yet');
    expect(query(`ibReviewNoClose-5-${D09}`)).toBeNull();
    // Neither order of that day has a fill price the close gave it: no button ticks them.
    expect(box(D09, 'A0').checked).toBe(false);
    expect(box(D09, 'A1').checked).toBe(false);
    // The old day tables and the old empty note are gone.
    expect(ids(/^ibAssumedDay-/)).toEqual([]);
    expect(query('ibPendingPanel')!.querySelector('table')).toBeNull();
    expect(query('ibPendingPanel')!.textContent).not.toContain('No day is running on assumed fills.');

    // What an "Edit and book" save said of the changed orders shows above the view too.
    await h.clickId(`ibEditAndBook-${D07}`);
    await h.submit();
    expect(ids(/^(ibAssumedResult|ibSettleUndoLine|ibReview)$/)).toEqual(['ibAssumedResult', 'ibSettleUndoLine', 'ibReview']);
    expect(text('ibAssumedResult')).toContain('Today\'s orders are fixed now and went out to Telegram. If Telegram did not take them, the run page says so and offers "Resend to Telegram".');
  });

  it('a day with rows whose close is not stored yet says that booking a row other than a take-profit settles it now', async () => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { plan: ibPlan({ date: '2026-12-10', assumedDays: [IB_DAY_FILLED], notCountedYet: D09, closePendingDay: DAY_PENDING }) });
    await mount(detail, [MAIN, { ...MAIN, id: 62, filledOn: D09 }], { notCountedYet: D09 });
    const note = query(`ibReviewNoClose-5-${D09}`)!;
    expect(note.textContent).toBe('No close stored yet: booking a row other than a take-profit settles this day now, and its other orders count as not filled');
    expect(note.className).toContain('text-warning');
    // A day with rows whose close is stored says nothing of it.
    expect(query(`ibReviewNoClose-5-${MAIN.filledOn}`)).toBeNull();
  });

  it("an assumed group's head shows close, high and the flag text, and Edit and book opens IbAssumedDialog", async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]));
    expect(ids(/^ibReviewGroup-/)).toEqual([`ibReviewGroup-5-${D07}`, `ibReviewGroup-5-${D08}`, `ibReviewGroup-5-${D09}`]);
    expect(text(`ibReviewGroupHead-5-${D07}`)).toBe('IB day SOXL · Mon 2026-12-07');
    expect(text(`ibReviewDay-5-${D07}`)).toBe('close $60.00 · high $61.20');
    expect(query(`ibAssumedFlag-${D07}`)).toBeNull();
    expect(text(`ibReviewDay-5-${D09}`)).toBe('close $65.00');
    // A flagged day: no close to show, its flag in words, every box hand only.
    expect(query(`ibReviewDay-5-${D08}`)).toBeNull();
    expect(text(`ibAssumedFlag-${D08}`)).toBe("No close is stored for that day. Nothing is assumed; book that day's fills.");
    expect(box(D08, 'N').checked).toBe(false);
    // Each order says which one it is, and why the close does not say it filled when that is more than "not filled".
    expect(text(`ibReviewOrder-${D07}#A0`)).toBe('Main buy');
    expect(text(`ibReviewOrder-${D07}#A7`)).toBe('Take profit');
    expect(query(`ibReviewOutcome-${D07}#A0`)).toBeNull();
    expect(text(`ibReviewOutcome-${D07}#A5`)).toBe('not placed (outside the acceptance range)');
    expect(text(`ibReviewOutcome-${D07}#A7`)).toBe('uncertain (not reached while the order was live, as far as the stored prices show)');
    // An assumed order is no row: it has no Edit and no Reject.
    expect(query(`ibReviewGroup-5-${D07}`)!.querySelector('[data-testid^="ibPendingEdit-"], [data-testid^="ibPendingReject-"]')).toBeNull();

    expect(btn(`ibEditAndBook-${D07}`).textContent).toBe('Edit and book');
    await h.clickId(`ibEditAndBook-${D07}`);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Fills of 2026-12-07');
    expect(h.value('ibAssumedShares-0')).toBe('3');
    // A click on the link ticks nothing.
    expect(box(D07, 'A2').checked).toBe(false);
  });

  it('New ticks the filled assumed orders, and Nothing filled on a nothing-filled day', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED, IB_DAY_NO_CLOSE, DAY_NOTHING]));
    // The view opens with New on: the two buys the close says filled; "Nothing filled" on the day the close says nothing filled.
    expect([0, 1, 2, 3, 4, 5, 6, 7].filter((i) => box(D07, `A${i}`).checked)).toEqual([0, 1]);
    expect(box(D07, 'N').checked).toBe(false);
    expect(box(D09, 'N').checked).toBe(true);
    expect(box(D09, 'A0').checked).toBe(false);
    expect(box(D08, 'N').checked).toBe(false);
    expect(text(`ibReviewNote-${D07}#A0`)).toBe('close ≤ limit');
    expect(text(`ibReviewOut-${D07}#A0`)).toBe('books it as filled');
    expect(text(`ibReviewOut-${D07}#A6`)).toBe('did not fill');
    expect(text(`ibReviewOut-${D09}#N`)).toBe('settles the day with nothing filled');
    expect(btn('ibReviewConfirm').textContent).toBe('Confirm checked (3)');
    const [v07, v09] = [versionOf(D07), versionOf(D09)];
    tab.tab.press.answers = [{ days: [dayResult(D07, [D07], 'done', { booked: 2, settled: 1 }), dayResult(D09, [D09], 'done', { settled: 1 })], ask: null }];
    await confirmChecked();
    expect(presses()).toEqual([
      {
        groups: [
          { day: D07, side: null, version: v07, take: [], delete: [], settle: { filled: [0, 1] }, keep: [] },
          { day: D09, side: null, version: v09, take: [], delete: [], settle: { filled: [] }, keep: [] },
        ],
      },
    ]);
    expect(text(`confirmCheckedDay-5-${D07}`)).toBe('2026-12-07: Done · 2 booked · day settled');
    expect(text(`confirmCheckedDay-5-${D09}`)).toBe('2026-12-09: Done · day settled');
    // The run page reads its books once the press is over.
    expect(state.changed).toBe(1);
  });

  it('what the answer says of the orders is said as after a confirm', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [MAIN]);
    expect(query('ibPendingOrders')).toBeNull();
    tab.tab.press.answers = [{ days: [dayResult(D07, [D07], 'done', { booked: 1 })], ask: null, orders: 'differ' }];
    await confirmChecked();
    expect(text('ibPendingOrders')).toBe('The orders sent today no longer match the books. They stay as sent; changes apply from the next trading morning.');
    expect(query('ibPendingOrders')!.getAttribute('role')).toBe('status');
    tab.tab.press.answers = [{ days: [dayResult(D07, [D07], 'done', { booked: 1 })], ask: null, orders: 'sent' }];
    await confirmChecked();
    expect(text('ibPendingOrders')).toBe('Today\'s orders are fixed now and went out to Telegram. If Telegram did not take them, the run page says so and offers "Resend to Telegram".');
    // A press that sent nothing again says nothing, and drops what the press before it said.
    tab.tab.press.answers = [{ days: [dayResult(D07, [D07], 'done', { booked: 1 })], ask: null, orders: null }];
    await confirmChecked();
    expect(query('ibPendingOrders')).toBeNull();
  });

  it('the oldest-first refusal reads "Settle {day} first: assumed days are settled oldest first."', async () => {
    await mount(ibAssumedDetail([IB_DAY_NO_CLOSE, DAY_NOTHING]));
    expect(box(D09, 'N').checked).toBe(true);
    const refused = [{ key: 'N', error: 'ib-settle-oldest-first', on: D08 }];
    tab.tab.press.answers = [{ days: [dayResult(D09, [D09], 'refused', { error: 'ib-settle-oldest-first', refused })], ask: null }];
    await confirmChecked();
    const failed = query(`ibReviewError-${D09}#N`)!;
    expect(failed.textContent).toBe('Settle 2026-12-08 first: assumed days are settled oldest first.');
    expect(failed.getAttribute('role')).toBe('alert');
    expect(text(`confirmCheckedDay-5-${D09}`)).toBe('2026-12-09: Refused · Settle 2026-12-08 first: assumed days are settled oldest first.');
    // The refused day keeps its tick.
    expect(box(D09, 'N').checked).toBe(true);
    // The popup says it first, in the same words, with the line the day failed on; OK leaves the result and the line's alert.
    expect(query('confirmCheckedAlert')!.closest('[role="alertdialog"]')).not.toBeNull();
    expect(query(`confirmCheckedAlertDay-5-${D09}`)!.querySelector('p')!.textContent).toBe('2026-12-09: Refused · Settle 2026-12-08 first: assumed days are settled oldest first.');
    expect(text(`confirmCheckedAlertWhy-5-${D09}`)).toBe('Failed on: Nothing filled');
    await click(query('confirmCheckedAlertOk')!);
    expect(query('confirmCheckedAlert')).toBeNull();
    expect(query(`ibReviewError-${D09}#N`)!.textContent).toBe('Settle 2026-12-08 first: assumed days are settled oldest first.');
    expect(text(`confirmCheckedDay-5-${D09}`)).toBe('2026-12-09: Refused · Settle 2026-12-08 first: assumed days are settled oldest first.');
  });

  it('a blocked cycle end lists its days once, on the line it failed on, in the result and in the popup', async () => {
    await mount(ibAssumedDetail([IB_DAY_NO_CLOSE, DAY_NOTHING]));
    const refused = [{ key: 'N', error: 'ib-cycle-end-blocked', days: CYCLE_END_BLOCKED_BODY.days }];
    tab.tab.press.answers = [{ days: [dayResult(D09, [D09], 'refused', { error: 'ib-cycle-end-blocked', refused })], ask: null }];
    await confirmChecked();
    expect(query(`confirmCheckedAlertDay-5-${D09}`)!.querySelector('p')!.textContent).toBe(`2026-12-09: Refused · ${CYCLE_END_BLOCKED_TEXT}`);
    expect(query(`confirmCheckedAlertDay-5-${D09}`)!.querySelector('p')!.className).toContain('whitespace-pre-line');
    await click(query('confirmCheckedAlertOk')!);
    expect(text(`confirmCheckedDay-5-${D09}`)).toBe(`2026-12-09: Refused · ${CYCLE_END_BLOCKED_TEXT}`);
    expect(query(`confirmCheckedDay-5-${D09}`)!.className).toContain('whitespace-pre-line');
    expect(query(`ibReviewError-${D09}#N`)!.textContent).toBe(CYCLE_END_BLOCKED_TEXT);
  });

  it('Edit opens IbPendingRowDialog; Reject keeps the keep question', async () => {
    // The order kind saved on the row is in the list, not in the view: the dialog opens with it.
    const saved = { ...MAIN, orderKind: 'quarter' as const, bookKind: 'quarter' as const };
    const gone = { ...IB_PENDING_BY_LABEL.differs, hasImage: false };
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [saved, gone]);
    expect(btn('ibPendingEdit-41').getAttribute('aria-label')).toBe('Edit: Buy 3 @ $60.00 on 2026-12-07');
    await h.clickId('ibPendingEdit-41');
    expect(document.querySelector('[role="dialog"] h3')?.textContent).toBe('Screenshot fill');
    expect(h.value('ibPendingSharesInput')).toBe('3');
    expect((query('ibPendingKindSelect') as unknown as HTMLSelectElement).value).toBe('quarter');
    // A click on a row link is no tick of the row's box: it was ticked by New and stays so.
    expect(box(D07, 'L41').checked).toBe(true);
    const before = tab.tab.view.gets;
    await h.submit();
    expect(state.calls.map((c) => [c.method, c.url])).toEqual([['PUT', '/api/ib/runs/5/pending/41']]);
    expect((state.calls[0]!.body as { orderKind: string }).orderKind).toBe('quarter');
    expect(h.dialogOpen()).toBe(false);
    expect(tab.tab.view.gets).toBe(before + 1);
    expect(state.changed).toBe(1);

    // A reject of a row with a stored screenshot asks first whether to keep it, and sends nothing until then.
    state.calls.reset();
    await h.clickId('ibPendingReject-41');
    expect(document.querySelector('[role="dialog"] h3')?.textContent).toBe('Rejecting this fill');
    expect(state.calls).toHaveLength(0);
    setIbTab([IB_DAY_FILLED], [gone]);
    await h.click('Keep for review');
    expect([...state.calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/41/reject', body: { keepImage: true } }]);
    expect(query('ibPendingReject-41')).toBeNull();
    expect(state.changed).toBe(2);
    // A row whose screenshot is gone has nothing to keep: it is rejected at once.
    state.calls.reset();
    await h.clickId('ibPendingReject-42');
    expect(h.dialogOpen()).toBe(false);
    expect([...state.calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/42/reject', body: {} }]);
  });

  it('labels show as notes; there is no per-row Confirm', async () => {
    const quarter = { ...MAIN, id: 60, orderKind: 'quarter' as const, bookKind: 'quarter' as const };
    const grown = { ...IB_PENDING_MARKED, id: 61, shares: 5, grownFrom: 3 };
    const rows = [...Object.values(IB_PENDING_BY_LABEL), IB_PENDING_MARKED, IB_PENDING_UNDATED, IB_PENDING_EDITED, quarter, grown, IB_PENDING_FUTURE, IB_PENDING_CLOSED];
    await mount(ibAssumedDetail([IB_DAY_FILLED], { warnDays: [{ date: D07, assumedFills: 2 }] }), rows);
    expect(ids(/^ibReviewGroup-/)).toEqual(['2026-12-03', '2026-12-04', '2026-12-05', D07, D09].map((day) => `ibReviewGroup-5-${day}`));
    const labels = Object.fromEntries([41, 42, 43, 44, 45, 46].map((id) => [id, text(`ibPendingLabel-${id}`)]));
    expect(labels).toEqual({ 41: 'as expected', 42: 'differs', 43: 'already booked', 44: 'not expected', 45: 'no orders that day', 46: 'not checked yet' });
    // What a label means is said beside it; "as expected" needs no words.
    expect(query('ibPendingLabelHint-41')).toBeNull();
    expect(text('ibPendingLabelHint-44')).toBe(en['ib.pendingLabelHint.not-expected']);
    // The plan's shares, where the row's differ from them.
    expect(text('ibPendingPlan-42')).toBe('the plan has 5 sh');
    expect(query('ibPendingPlan-41')).toBeNull();
    // The kind a row books as: the saved kind, the matched order's, or none, which settles a day that counts assumed fills.
    expect(text('ibPendingBooks-41')).toBe('books as: Main buy');
    expect(text('ibPendingBooks-60')).toBe('books as: Quarter sell');
    expect(text('ibPendingBooks-44')).toBe('books with no order kind, which settles 2026-12-07: its other assumed fills stop counting. Set the order with Edit to keep them.');
    expect(query('ibPendingBooks-44')!.className).toContain('text-warning');
    expect(text('ibPendingBooks-45')).toBe('books with no order kind');
    expect(query('ibPendingBooks-45')!.className).toContain('text-muted-foreground');
    // The mark with the other fill's price, the grown hint and "edited".
    expect(text('ibPendingDup-47')).toBe('possible duplicate of a fill at $60.00 (booked, waiting or rejected)');
    expect(text('ibPendingGrown-61')).toBe('3 shares of this order are already booked; taking this row books 5 more. Edit the booked fill to 5 and reject this row instead.');
    expect(query('ibPendingGrown-41')).toBeNull();
    expect(text('ibPendingEdited-50')).toBe('edited');
    // Why a box cannot be ticked, or only by hand, is the view's to say.
    expect(text(`ibReviewWhy-${D07}#L47`)).toBe('possible duplicate: tick it by hand');
    expect(text(`ibReviewWhy-${D07}#L48`)).toBe('no date read: tick it by hand');
    expect(box(D09, 'L49').disabled).toBe(true);
    expect(text(`ibReviewWhy-${D09}#L49`)).toBe('dated after today: edit the date first');
    expect(box('2026-12-03', 'L51').disabled).toBe(true);
    expect(text('ibReviewWhy-2026-12-03#L51')).toBe('belongs to a cycle that has ended');
    // A row that cannot be booked settles nothing, and keeps Edit and Reject.
    expect(btn('ibPendingEdit-51').textContent).toBe('Edit');
    expect(btn('ibPendingReject-51').textContent).toBe('Reject');
    // The day's assumed orders are listed as replaced by its rows.
    expect(query(`ibReviewReplaced-5-${D07}`)!.querySelector('[data-part="caption"]')!.textContent).toBe('Assumed, replaced by the screenshot rows');
    // The screenshot of a group, by its number.
    expect(query(`ibReviewShot-5-${D07}-1`)!.querySelector('img')).not.toBeNull();

    expect(ids(/^ibPendingConfirm/)).toEqual([]);
    expect(h.findButton('Confirm')).toBeUndefined();
    expect(btn('ibReviewConfirm').textContent).toMatch(/^Confirm checked \(\d+\)$/);
  });
});
