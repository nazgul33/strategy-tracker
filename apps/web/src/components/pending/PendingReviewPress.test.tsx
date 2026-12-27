// What the pending review keeps and sends around a press: MR's bucket picks beside the ticks, the groups a second press after an IB ask may
// carry, and a refused "Nothing filled" on its own box.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { dayResult, pendingReviewPage } from '../../testing/pendingReviewPage';
import { IB_ASSUMED_DAY, IB_FLAGGED_DAY, IB_NOTHING_DAY, groupWire, lineWire, myr, sideWire, withVersion } from '../../testing/pendingView';
import type { IbAskWire, PressAcceptWire, ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const page = await pendingReviewPage();
const { d, server, stubAdapter, open, settle, byId, query, box, click, act, rerender } = page;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const id = (key: string, g: ViewGroupWire) => `${g.key}#${key}`;
const boxOf = (key: string, g: ViewGroupWire) => box(`xReviewBox-${id(key, g)}`);
const text = (testId: string) => byId(testId).textContent;
const ticked = (g: ViewGroupWire): string[] =>
  [...byId(`xReviewGroup-${g.runId}-${g.key}`).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    .filter((b) => b.checked)
    .map((b) => b.getAttribute('data-testid')!.split('#')[1]!)
    .sort();
const confirm = async () => {
  await click(byId('xReviewConfirm'));
  await click(byId('confirmCheckedGo'));
  await settle();
};

/** An MR sell day of two new rows; the first needs a bucket. */
const SELL_DAY = groupWire('2026-12-11:sell', 9, {
  lines: [
    lineWire('new', sideWire('L30', { side: 'sell', filledOn: '2026-12-11', shares: 5, price: myr('21.00') }), null),
    lineWire('new', sideWire('L31', { side: 'sell', filledOn: '2026-12-11', shares: 2, price: myr('20.50') }), null),
  ],
});
const L30 = id('L30', SELL_DAY);
/** MR's adapter in small: a picker in the left cell, and "Choose a bucket" while the ticked L30 has none. */
const mr = () =>
  stubAdapter({
    strategy: 'mr',
    press: page.press,
    leftCells: (side, _line, _g, _boxOn, _replace, pick, onPick) =>
      d(
        'button',
        { type: 'button', 'data-testid': `pick-${side.key}`, onClick: () => onPick({ bucketIdx: 2, bucketIntent: 'add' }) },
        pick === undefined ? 'no bucket' : `bucket ${pick.bucketIdx}`,
      ),
    blocks: (_groups, on, picks) => (on.has(L30) && !picks.has(L30) ? 'Choose a bucket' : null),
  });
const go = () => byId('xReviewConfirm') as HTMLButtonElement;

describe('PendingReview: picks, asks and refusals around a press', () => {
  afterEach(() => page.unmount());

  it('keeps the bucket picks beside the ticks: they reach the left cells, the block reason and the press, and stay with their ticks after a re-read', async () => {
    await open([SELL_DAY], { adapter: mr() });
    // The adapter's reason keeps Confirm checked disabled and is shown beside it.
    expect(go().disabled).toBe(true);
    expect(text('xReviewBlocked')).toBe('Choose a bucket');
    await click(byId('pick-L30'));
    expect(text('pick-L30')).toBe('bucket 2');
    expect(boxOf('L30', SELL_DAY).checked).toBe(true);
    expect(go().disabled).toBe(false);
    expect(query('xReviewBlocked')).toBeNull();

    const refused = [{ key: 'L31', error: 'choose-bucket' }, { key: 'L30', error: 'pending-day-held', by: 'L31' }];
    server.answers = [{ days: [dayResult(SELL_DAY.day, [SELL_DAY.key], 'refused', { error: 'choose-bucket', refused })], ask: null }];
    server.groups = [{ ...SELL_DAY }];
    await confirm();
    expect(server.presses[0]!.body.groups[0]!.take).toEqual([{ key: 'L30', bucketIdx: 2, bucketIntent: 'add' }, { key: 'L31' }]);
    // The day was refused: the tick and its pick are as they were.
    expect(ticked(SELL_DAY)).toEqual(['L30', 'L31']);
    expect(text('pick-L30')).toBe('bucket 2');
    expect(go().disabled).toBe(false);
    page.unmount();

    // A group that reads differently opens again: its pick goes with its ticks.
    await open([SELL_DAY], { adapter: mr() });
    await click(byId('pick-L30'));
    await click(boxOf('L31', SELL_DAY));
    server.groups = [withVersion(SELL_DAY, 'ffffffffffffffff')];
    await act(() => server.reread());
    expect(ticked(SELL_DAY)).toEqual(['L30', 'L31']);
    expect(text('pick-L30')).toBe('no bucket');
    expect(text('xReviewBlocked')).toBe('Choose a bucket');
    // A re-read that brings another group leaves this one as it reads: its tick and its pick stay, and the new group opens with New.
    await click(byId('pick-L30'));
    await click(boxOf('L31', SELL_DAY));
    const later = groupWire('2026-12-12:sell', 9, { lines: [lineWire('new', sideWire('L40', { side: 'sell', filledOn: '2026-12-12', price: myr('22.00') }), null)] });
    server.groups = [{ ...withVersion(SELL_DAY, 'ffffffffffffffff') }, later];
    await act(() => server.reread());
    expect(ticked(SELL_DAY)).toEqual(['L30']);
    expect(text('pick-L30')).toBe('bucket 2');
    expect(ticked(later)).toEqual(['L40']);
  });

  it('after an ask, the second press sends the asking day and the later days that read as the confirm step showed them; a reopened group waits unsent', async () => {
    const [D10, D11, D14] = [IB_FLAGGED_DAY, IB_NOTHING_DAY, IB_ASSUMED_DAY];
    const ask: IbAskWire = { day: D11.day, kind: 'cycle-end', endsOn: D11.day, seq: 3, book: [], token: 'tok', leaves: [], later: [D14.day] };
    const asked: IbAskWire[] = [];
    const ib = stubAdapter({ strategy: 'ib', press: page.press, askAccept: async (a) => (asked.push(a), { day: a.day, acceptCycleEnd: 'tok' }) });
    await open([D10, D11, D14], { adapter: ib });
    // The owner's own ticks: "Nothing filled" on the flagged day, and the sell instead of the second buy on the last day.
    await click(boxOf('N', D10));
    await click(boxOf('A1', D14));
    await click(boxOf('A2', D14));
    expect(ticked(D14)).toEqual(['A0', 'A2']);
    server.answers = [
      { days: [dayResult(D10.day, [D10.key], 'done'), dayResult(D11.day, [D11.key], 'not-run'), dayResult(D14.day, [D14.key], 'not-run')], ask },
      { days: [dayResult(D11.day, [D11.key], 'done', { settled: 1 })], ask: null },
    ];
    // The re-read: the earlier day still shows as it was, the asking day too, and the last day reads differently.
    const changed = withVersion(D14, 'ffffffffffffffff');
    server.groups = [{ ...D10 }, { ...D11 }, changed];
    await confirm();
    expect(asked).toEqual([ask]);
    expect(server.presses).toHaveLength(2);
    expect(server.presses[1]!.body).toEqual({
      groups: [{ day: D11.day, side: null, version: D11.version, take: [], delete: [], settle: { filled: [] }, keep: [] }],
      accept: { day: D11.day, acceptCycleEnd: 'tok' },
    });
    // The reopened day shows New again, not the ticks the step listed, and nothing of it was sent.
    expect(ticked(changed)).toEqual(['A0', 'A1']);
    expect(text(`confirmCheckedDay-7-${D14.day}`)).toBe('2026-12-14: Not run');
    expect(ticked(D10)).toEqual(['N']);
  });

  it('after an ask whose own day reads differently, nothing is asked and nothing is sent', async () => {
    const [D11, D14] = [IB_NOTHING_DAY, IB_ASSUMED_DAY];
    const ask: IbAskWire = { day: D11.day, kind: 'early-loss', dates: ['2026-12-09'] };
    const asked: IbAskWire[] = [];
    await open([D11, D14], { adapter: stubAdapter({ strategy: 'ib', press: page.press, askAccept: async (a) => (asked.push(a), { day: a.day, acceptEarlyLoss: true }) }) });
    server.answers = [{ days: [dayResult(D11.day, [D11.key], 'not-run'), dayResult(D14.day, [D14.key], 'not-run')], ask }];
    server.groups = [withVersion(D11, 'ffffffffffffffff'), { ...D14 }];
    await confirm();
    expect(asked).toEqual([]);
    expect(server.presses).toHaveLength(1);
    expect(server.pressed).toBe(1);
    // The popup says the page was read again.
    expect(byId(`confirmCheckedAlertDay-7-${D11.day}`).querySelector('p')!.textContent).toBe('2026-12-11: Not run');
    expect(text(`confirmCheckedAlertWhy-7-${D11.day}`)).toBe('The page was out of date and has been read again.');
    expect(text(`confirmCheckedAlertWhy-7-${D14.day}`)).toBe('An earlier day of this run stopped.');
  });

  it('an ask answered after another read changed the asking day, or took it away, sends nothing more and leaves the ticks as that read left them', async () => {
    const [D11, D14] = [IB_NOTHING_DAY, IB_ASSUMED_DAY];
    const ask: IbAskWire = { day: D11.day, kind: 'early-loss', dates: ['2026-12-09'] };
    for (const after of [[withVersion(D11, 'ffffffffffffffff'), { ...D14 }], [{ ...D14 }]]) {
      let answer!: (accept: PressAcceptWire | null) => void;
      const adapter = stubAdapter({ strategy: 'ib', press: page.press, askAccept: () => new Promise((resolve) => { answer = resolve; }) });
      await open([D11, D14], { adapter });
      await click(boxOf('A2', D14));
      server.answers = [{ days: [dayResult(D11.day, [D11.key], 'not-run'), dayResult(D14.day, [D14.key], 'not-run')], ask }];
      server.groups = [{ ...D11 }, { ...D14 }];
      await confirm();
      // The question is open; while it is, another read (an upload, a write in another tab) lands.
      expect(server.presses).toHaveLength(1);
      expect(server.pressed).toBe(0);
      server.groups = after;
      await act(() => server.reread());
      await act(async () => answer({ day: D11.day, acceptEarlyLoss: true }));
      await settle();
      expect(server.presses).toHaveLength(1);
      expect(server.pressed).toBe(1);
      // The later day reads as it did: its ticks, the hand tick included, stay for the owner's next press.
      expect(ticked(D14)).toEqual(['A0', 'A1', 'A2']);
      expect(text(`confirmCheckedAlertWhy-7-${D11.day}`)).toBe('The page was out of date and has been read again.');
      page.unmount();
    }
  });

  it('the confirm step rests while the view is read again: neither Back nor Confirm works until the read is in', async () => {
    const adapter = stubAdapter({ strategy: 'ib', press: page.press });
    await open([IB_ASSUMED_DAY], { adapter });
    await click(byId('xReviewConfirm'));
    const [back, go] = [byId('confirmCheckedBack') as HTMLButtonElement, byId('confirmCheckedGo') as HTMLButtonElement];
    expect([back.disabled, go.disabled]).toEqual([false, false]);
    // The page starts a read of its own (an upload landed) with the step open.
    await rerender(d(page.Page, { adapter, reading: true }));
    expect([back.disabled, go.disabled]).toEqual([true, true]);
    await click(go);
    await click(back);
    await settle();
    expect(server.presses).toHaveLength(0);
    expect(query('confirmCheckedStep')).not.toBeNull();
    await rerender(d(page.Page, { adapter, reading: false }));
    expect([back.disabled, go.disabled]).toEqual([false, false]);
  });

  it('tells the page when a press begins and when it is over, its re-read and its question included', async () => {
    const ask: IbAskWire = { day: IB_ASSUMED_DAY.day, kind: 'early-loss', dates: ['2026-12-09'] };
    let answer!: (accept: PressAcceptWire | null) => void;
    const adapter = stubAdapter({ strategy: 'ib', press: page.press, askAccept: () => new Promise((resolve) => { answer = resolve; }) });
    await open([IB_ASSUMED_DAY], { adapter });
    // Mounted, and not pressing.
    expect(server.busy).toEqual([false]);
    server.answers = [{ days: [dayResult(IB_ASSUMED_DAY.day, [IB_ASSUMED_DAY.key], 'not-run')], ask }];
    server.groups = [{ ...IB_ASSUMED_DAY }];
    await confirm();
    // The question is open: the press is not over.
    expect(server.busy).toEqual([false, true]);
    await act(async () => answer(null));
    await settle();
    expect(server.busy).toEqual([false, true, false]);
    // A read of the page's own is no press.
    await act(() => server.reread());
    expect(server.busy).toEqual([false, true, false]);
  });

  it('a refused Nothing filled shows its reason on its own box', async () => {
    const [D11, D14] = [IB_NOTHING_DAY, IB_ASSUMED_DAY];
    await open([D11, D14], { adapter: stubAdapter({ strategy: 'ib', press: page.press, errorText: (code, r) => `refused: ${code} on ${r.on ?? '?'}` }) });
    const refused = [{ key: 'N', error: 'ib-settle-oldest-first', on: '2026-12-10' }];
    server.answers = [{ days: [dayResult(D11.day, [D11.key], 'refused', { error: 'ib-settle-oldest-first', refused }), dayResult(D14.day, [D14.key], 'not-run')], ask: null }];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    const failed = byId(`xReviewError-${id('N', D11)}`);
    expect(failed.getAttribute('role')).toBe('alert');
    expect(failed.textContent).toBe('refused: ib-settle-oldest-first on 2026-12-10');
    expect(byId(`xReviewLine-${id('N', D11)}`).contains(failed)).toBe(true);
    expect(ticked(D11)).toEqual(['N']);
    expect(text(`confirmCheckedDay-7-${D11.day}`)).toBe('2026-12-11: Refused · refused: ib-settle-oldest-first on 2026-12-10');
  });
});
