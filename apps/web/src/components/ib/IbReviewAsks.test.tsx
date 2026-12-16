// The questions an IB "Confirm checked" stops on (spec D-IB1 to D-IB3, D21, D30): the cycle end, an early take-profit that would stop
// counting and the move of later fills; what the repeat carries for the asking day; and the tab's own buttons, which rest while a press runs.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLastSettleDto } from '../../api.ib.types';
import { holdNext } from '../../testing/holdFetch';
import { IB_DAY_FILLED, IB_DAY_QUIET, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { ibReviewTab } from '../../testing/ibReviewTab';
import { dayResult } from '../../testing/pendingReviewPage';

GlobalRegistrator.register();

const tab = await ibReviewTab();
const { act, h, state, start, stop, mount, query, btn, text, box, click, confirmChecked, presses } = tab;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const [D07, D09] = ['2026-12-07', '2026-12-09'];
const MAIN = IB_PENDING_BY_LABEL['as-expected'];
const NOT_RUN = dayResult(D07, [D07], 'not-run');
const DONE = { days: [dayResult(D07, [D07], 'done', { booked: 1 })], ask: null };
const END = {
  day: D07, kind: 'cycle-end', endsOn: '2026-12-08', seq: 2, token: 'tok-1', leaves: [], later: [],
  book: [{ date: '2026-12-04', fills: [{ side: 'buy', kind: 'main', shares: 3, price: '600000' }] }],
};
const LOSS = { day: D07, kind: 'early-loss', dates: ['2026-12-05'] };
const REBOOK = { day: D07, kind: 'rebook-later', endsOn: '2026-12-08', later: [], moves: [91, 92] };
const asking = (ask: unknown) => ({ days: [NOT_RUN], ask });
const accepts = () => (presses() as { accept?: unknown }[]).map((body) => body.accept);
/** The groups a press sent, by day. */
const sentDays = () => (presses() as { groups: { day: string }[] }[]).map((body) => body.groups.map((g) => g.day));
const settle = async () => {
  await h.flush();
  await h.settle();
};

describe('the IB Pending tab: the asks of a press', () => {
  beforeEach(() => start());
  afterEach(stop);

  /** A day of one waiting row, ticked by New, and a later assumed day nothing ticks. */
  const open = () => mount(ibAssumedDetail([IB_DAY_FILLED, IB_DAY_QUIET]), [MAIN]);

  it('a cycle-end ask opens the cycle-end step and presses again with the token on that day', async () => {
    await open();
    tab.tab.press.answers = [asking(END), DONE];
    await confirmChecked();
    expect(presses()).toHaveLength(1);
    expect(accepts()).toEqual([undefined]);
    // The warning a typed write shows: what ends, and the days it books as assumed.
    expect(document.querySelector('[role="dialog"] h3')?.textContent).toBe('This ends cycle 2');
    expect(text('ibCycleEndDay-2026-12-04')).toBe('2026-12-04: Buy 3 sh @ $60.00 (Main buy)');
    expect(query('ibCycleEndChanged')).toBeNull();
    expect(query('ibCycleEndLater')).toBeNull();
    // While the question is open, nothing else of the tab works.
    expect(box(D07, 'L41').disabled).toBe(true);
    expect(btn(`ibEditAndBook-${D07}`).disabled).toBe(true);
    expect(state.changed).toBe(0);

    await h.clickId('ibCycleEndAccept');
    await settle();
    expect(h.dialogOpen()).toBe(false);
    expect(accepts()).toEqual([undefined, { day: D07, acceptCycleEnd: 'tok-1' }]);
    expect(sentDays()).toEqual([[D07], [D07]]);
    expect(text(`confirmCheckedDay-5-${D07}`)).toBe('2026-12-07: Done · 1 booked');
    expect(state.changed).toBe(1);
    expect(btn(`ibEditAndBook-${D07}`).disabled).toBe(false);
  });

  it('Cancel at the cycle-end step sends nothing more and keeps the ticks; the next press asks again and carries no old answer', async () => {
    await open();
    tab.tab.press.answers = [asking(END), asking(END), DONE];
    await confirmChecked();
    await h.click('Cancel');
    await settle();
    expect(presses()).toHaveLength(1);
    expect(box(D07, 'L41').checked).toBe(true);
    expect(text(`confirmCheckedDay-5-${D07}`)).toBe('2026-12-07: Not run');
    expect(state.changed).toBe(1);
    // His own choice: no popup says the day was not written.
    expect(query('confirmCheckedAlert')).toBeNull();

    await confirmChecked();
    expect(accepts()).toEqual([undefined, undefined]);
    // The same end again is no changed end: this is a new press.
    expect(query('ibCycleEndChanged')).toBeNull();
    await h.clickId('ibCycleEndAccept');
    await settle();
    expect(accepts()).toEqual([undefined, undefined, { day: D07, acceptCycleEnd: 'tok-1' }]);
  });

  it('an end that changed since it was accepted asks again, headed by the changed line, and the repeat carries the new token', async () => {
    await open();
    tab.tab.press.answers = [asking(END), asking({ ...END, token: 'tok-2' }), DONE];
    await confirmChecked();
    await h.clickId('ibCycleEndAccept');
    await settle();
    expect(text('ibCycleEndChanged')).toBe('The run changed since the last warning. This is what ending the cycle books now.');
    await h.clickId('ibCycleEndAccept');
    await settle();
    expect(accepts()).toEqual([undefined, { day: D07, acceptCycleEnd: 'tok-1' }, { day: D07, acceptCycleEnd: 'tok-2' }]);
  });

  it('an early-loss ask opens IbEarlyLossStep and presses again with acceptEarlyLoss', async () => {
    await open();
    tab.tab.press.answers = [asking(LOSS), DONE];
    await confirmChecked();
    expect(text('ibEarlyLoss')).toContain("This change makes the take-profit assumed for 2026-12-05 no longer fit the run's fills: it would stop counting.");
    expect(presses()).toHaveLength(1);
    await h.clickId('ibEarlyLossAccept');
    await settle();
    expect(query('ibEarlyLoss')).toBeNull();
    expect(accepts()).toEqual([undefined, { day: D07, acceptEarlyLoss: true }]);
    expect(text(`confirmCheckedDay-5-${D07}`)).toBe('2026-12-07: Done · 1 booked');
  });

  it('Cancel at the early-loss step sends nothing more and keeps the ticks', async () => {
    await open();
    tab.tab.press.answers = [asking(LOSS)];
    await confirmChecked();
    await h.click('Cancel');
    await settle();
    expect(query('ibEarlyLoss')).toBeNull();
    expect(presses()).toHaveLength(1);
    expect(box(D07, 'L41').checked).toBe(true);
    expect(box(D07, 'L41').disabled).toBe(false);
    expect(query('confirmCheckedAlert')).toBeNull();
  });

  it('a rebook-later ask presses again with rebookLater', async () => {
    await open();
    tab.tab.press.answers = [asking(REBOOK), DONE];
    await confirmChecked();
    // It opens no step of its own: the cycle end that follows names the fills that move.
    expect(h.dialogOpen()).toBe(false);
    expect(accepts()).toEqual([undefined, { day: D07, rebookLater: true }]);
  });

  it('rebook-later, then cycle-end: the repeat carries both answers, and the warning names the fills that move', async () => {
    await open();
    tab.tab.press.answers = [asking(REBOOK), asking({ ...END, moves: [91, 92] }), DONE];
    await confirmChecked();
    expect(accepts()).toEqual([undefined, { day: D07, rebookLater: true }]);
    expect(text('ibCycleEndLater')).toBe('2 later fill(s) dated on or after 2026-12-08 move into cycle 3 with this change, keeping their dates, prices and fees.');
    // The first of the two asks was no accepted end: this warning is not a changed one.
    expect(query('ibCycleEndChanged')).toBeNull();
    await h.clickId('ibCycleEndAccept');
    await settle();
    expect(accepts()).toEqual([undefined, { day: D07, rebookLater: true }, { day: D07, rebookLater: true, acceptCycleEnd: 'tok-1' }]);
    expect(text(`confirmCheckedDay-5-${D07}`)).toBe('2026-12-07: Done · 1 booked');
  });

  it('cycle-end, then early-loss: the repeat carries the token and the flag together', async () => {
    await open();
    tab.tab.press.answers = [asking(END), asking(LOSS), DONE];
    await confirmChecked();
    await h.clickId('ibCycleEndAccept');
    await settle();
    expect(query('ibEarlyLoss')).not.toBeNull();
    await h.clickId('ibEarlyLossAccept');
    await settle();
    expect(accepts()).toEqual([undefined, { day: D07, acceptCycleEnd: 'tok-1' }, { day: D07, acceptCycleEnd: 'tok-1', acceptEarlyLoss: true }]);
    expect(h.dialogOpen()).toBe(false);
    expect(state.changed).toBe(1);
  });

  it('all three in a row: the last repeat carries the move, the token and the flag', async () => {
    await open();
    tab.tab.press.answers = [asking(REBOOK), asking({ ...END, moves: [91] }), asking(LOSS), DONE];
    await confirmChecked();
    await h.clickId('ibCycleEndAccept');
    await settle();
    await h.clickId('ibEarlyLossAccept');
    await settle();
    expect(accepts().at(-1)).toEqual({ day: D07, rebookLater: true, acceptCycleEnd: 'tok-1', acceptEarlyLoss: true });
    expect(presses()).toHaveLength(4);
  });

  it('a new press forgets what the press before it accepted', async () => {
    await open();
    tab.tab.press.answers = [asking(END), asking(LOSS), asking(LOSS), DONE];
    await confirmChecked();
    await h.clickId('ibCycleEndAccept');
    await settle();
    // The owner backs out at the second question: the end he accepted belongs to this press only.
    await h.click('Cancel');
    await settle();
    expect(presses()).toHaveLength(2);
    await confirmChecked();
    await h.clickId('ibEarlyLossAccept');
    await settle();
    expect(accepts()).toEqual([undefined, { day: D07, acceptCycleEnd: 'tok-1' }, undefined, { day: D07, acceptEarlyLoss: true }]);
  });

  it('an answer given for one day is not sent for another', async () => {
    await open();
    await click(box(D09, 'N'));
    tab.tab.press.answers = [
      asking(END),
      { days: [dayResult(D07, [D07], 'done', { booked: 1 }), dayResult(D09, [D09], 'not-run')], ask: { ...LOSS, day: D09 } },
      { days: [dayResult(D09, [D09], 'done', { settled: 1 })], ask: null },
    ];
    await confirmChecked();
    await h.clickId('ibCycleEndAccept');
    await settle();
    await h.clickId('ibEarlyLossAccept');
    await settle();
    expect(accepts()).toEqual([undefined, { day: D07, acceptCycleEnd: 'tok-1' }, { day: D09, acceptEarlyLoss: true }]);
  });
});

describe('the IB Pending tab: its own buttons rest while a press runs', () => {
  const LAST: IbLastSettleDto = { id: 12, how: 'manual', days: ['2026-12-06'], fills: 1, at: '2026-12-09T14:35:00.000Z', undoable: true, blockedBy: null };
  const OWN = ['ibFilledAsAssumed', `ibEditAndBook-${D07}`, 'ibSettleUndoButton'];

  beforeEach(() => start());
  afterEach(stop);

  it('"Filled as assumed", "Edit and book" and Undo are disabled from the press to the end of its re-read, and work again after it', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED, IB_DAY_QUIET], { lastSettle: LAST }), [MAIN]);
    for (const id of OWN) expect(btn(id).disabled).toBe(false);
    const hold = holdNext('POST', '/pending/confirm-checked');
    await h.clickId('ibReviewConfirm');
    await act(async () => btn('confirmCheckedGo').click());
    await h.flush();
    for (const id of OWN) expect(btn(id).disabled).toBe(true);
    // The step's own buttons rest too.
    expect(btn('confirmCheckedBack').disabled).toBe(true);
    await act(async () => hold.release());
    await settle();
    for (const id of OWN) expect(btn(id).disabled).toBe(false);
  });

  it('while "Filled as assumed" runs, nothing of the view can be ticked or pressed', async () => {
    const assumed = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: { days: [], left: [], fillIds: [], resent: false, delivered: false } };
    stop();
    start([assumed]);
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [MAIN]);
    const hold = holdNext('POST', '/assumed');
    await h.clickId('ibFilledAsAssumed');
    await act(async () => h.button('Confirm').click());
    await h.flush();
    expect(box(D07, 'L41').disabled).toBe(true);
    expect(btn('ibReviewConfirm').disabled).toBe(true);
    // The view rests a row's links through the fieldset it puts around them.
    expect(btn('ibPendingReject-41').closest('fieldset')!.disabled).toBe(true);
    expect(btn(`ibEditAndBook-${D07}`).disabled).toBe(true);
    await act(async () => hold.release());
    await settle();
    expect(box(D07, 'L41').disabled).toBe(false);
    expect(btn('ibReviewConfirm').disabled).toBe(false);
  });
});
