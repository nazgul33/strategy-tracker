// The pending review as a page mounts it (spec D14, D17, D21, D26, D29): run heads and groups, the opening ticks, the footer, the confirm step,
// the press per run, and what a refused, stale, failed or asking press leaves on the view.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { ApiError, NetworkError } from '../../api';
import en from '../../i18n/en.json';
import { dayResult, pendingReviewPage } from '../../testing/pendingReviewPage';
import { IB_ASSUMED_DAY, IB_FLAGGED_DAY, IB_NOTHING_DAY, MR_CORRECTION_DAY, OWNER_EXAMPLE, groupWire, lineWire, myr, sideWire, withVersion } from '../../testing/pendingView';
import type { IbAskWire, ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const page = await pendingReviewPage();
const { d, server, stubAdapter, open, settle, byId, query, box, click, act } = page;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const G = OWNER_EXAMPLE;
const M = MR_CORRECTION_DAY;
/** The sells of the owner's day: one new row. */
const SELLS = groupWire('2026-12-08:sell', 5, {
  lines: [lineWire('new', sideWire('L9', { side: 'sell', shot: 1, shares: 2, price: myr('32.40'), orderPrice: myr('32.40') }), null)],
});
const gid = (g: ViewGroupWire) => `${g.runId}-${g.key}`;
const id = (key: string, g: ViewGroupWire = G) => `${g.key}#${key}`;
const boxOf = (key: string, g: ViewGroupWire = G) => box(`xReviewBox-${id(key, g)}`);
const text = (testId: string) => byId(testId).textContent;
/** The keys of a group's ticked boxes. */
const ticked = (g: ViewGroupWire): string[] =>
  [...byId(`xReviewGroup-${gid(g)}`).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    .filter((b) => b.checked)
    .map((b) => b.getAttribute('data-testid')!.split('#')[1]!)
    .sort();
const adapter = (over: Parameters<typeof stubAdapter>[0] = {}) => stubAdapter({ press: page.press, ...over });
/** "Confirm checked", then "Confirm" in the step, and everything that follows. */
const confirm = async () => {
  await click(byId('xReviewConfirm'));
  await click(byId('confirmCheckedGo'));
  await settle();
};
const HELD = 'not written: Buy 3 @ $30.10 of the same day was refused (a day goes through whole)';

describe('PendingReview', () => {
  afterEach(() => page.unmount());

  it('one section per group under a head per run', async () => {
    const heads = { 5: d('span', { 'data-testid': 'held-5' }, '12 shares held'), 9: null };
    await open([G, SELLS, M], { adapter: adapter({ ticker: (g) => `T${g.runId}` }), heads });
    const order = [...document.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')!).filter((name) => /^xReview(Run|Group)-/.test(name));
    expect(order).toEqual(['xReviewRun-5', `xReviewGroup-${gid(G)}`, `xReviewGroup-${gid(SELLS)}`, 'xReviewRun-9', `xReviewGroup-${gid(M)}`]);
    expect(byId(`xReviewGroup-${gid(G)}`).tagName).toBe('SECTION');
    expect(text('xReviewRunTitle-5')).toBe('VR run #5 · T5');
    expect(byId('xReviewRun-5').contains(byId('held-5'))).toBe(true);
    expect(text('xReviewRunCount-5')).toBe('2 groups waiting');
    expect(text('xReviewRunCount-9')).toBe('1 group waiting');
    // With several runs the footer names each group's run.
    expect(text(`xReviewFootGroup-${gid(SELLS)}`)).toBe('VR run #5 · Sell T5 · Tue 2026-12-08: +1 fill, sold +2 sh, +$64.80 · 1 booked after');
    page.unmount();
    // A run the page gives no head (a run's own tab) has none.
    await open([G], { adapter: adapter() });
    expect(query('xReviewRun-5')).toBeNull();
    page.unmount();
    await open([], { adapter: adapter() });
    expect(text('xReviewEmpty')).toBe('Nothing is waiting for review.');
    expect(query('xReviewConfirm')).toBeNull();
  });

  it('opens with New and Updates ticked and says so under the toolbar', async () => {
    await open([G, SELLS], { adapter: adapter() });
    expect(ticked(G)).toEqual(['L2', 'L3', 'R4']);
    expect(ticked(SELLS)).toEqual(['L9']);
    expect(text('pendingReviewSaid')).toBe('Opens with New and Updates on. Differs and Booked only start off.');
    // A button says what it did; a group's own button names its group.
    await click(byId('pendingReviewToggle-bookedOnly'));
    expect(ticked(G)).toEqual(['L2', 'L3', 'R2', 'R3', 'R4']);
    expect(text('pendingReviewSaid')).toBe('Booked only: 2 of 2 ticked.');
    await click(byId(`xReviewGroupClear-${gid(G)}`));
    expect(ticked(G)).toEqual([]);
    expect(ticked(SELLS)).toEqual(['L9']);
    expect(text('pendingReviewSaid')).toBe('Buy Tue 2026-12-08: Cleared every tick.');
    await click(byId('pendingReviewMatch'));
    expect(text('pendingReviewSaid')).toBe('Match screenshots: 8 boxes ticked.');
  });

  it("the footer shows each group's summary, Book n · delete m, and Confirm checked (n)", async () => {
    await open([G, SELLS], { adapter: adapter() });
    expect(text(`xReviewFootGroup-${gid(G)}`)).toBe('Buy Tue 2026-12-08: +2 fills, −1 fill, bought +3 sh, +$90.55 · 6 booked after');
    // A sell day says shares sold, never shares gained.
    expect(text(`xReviewFootGroup-${gid(SELLS)}`)).toBe('Sell Tue 2026-12-08: +1 fill, sold +2 sh, +$64.80 · 1 booked after');
    expect(text('xReviewFootTotal')).toBe('Book 3 · delete 1');
    expect(byId('xReviewFootTotal').getAttribute('aria-live')).toBe('polite');
    expect(text('xReviewConfirm')).toBe('Confirm checked (4)');
    expect((byId('xReviewConfirm') as HTMLButtonElement).disabled).toBe(false);
    await click(byId('pendingReviewClear'));
    expect(text(`xReviewFootGroup-${gid(G)}`)).toBe('Buy Tue 2026-12-08: no change');
    expect(text('xReviewFootTotal')).toBe('Book 0 · delete 0');
    // Nothing ticked: the press would still clear the example's `same` row.
    expect(text('xReviewConfirm')).toBe('Clear booked rows (1)');
    expect((byId('xReviewConfirm') as HTMLButtonElement).disabled).toBe(false);
    page.unmount();
    // An IB day: the shares bought and sold, and what becomes of its assumed orders.
    await open([IB_FLAGGED_DAY, IB_NOTHING_DAY, IB_ASSUMED_DAY], { adapter: adapter({ strategy: 'ib' }) });
    expect(text(`xReviewFootGroup-${gid(IB_FLAGGED_DAY)}`)).toBe('IB day Thu 2026-12-10: stays assumed');
    expect(text(`xReviewFootGroup-${gid(IB_NOTHING_DAY)}`)).toBe('IB day Fri 2026-12-11: settled with nothing filled');
    expect(text(`xReviewFootGroup-${gid(IB_ASSUMED_DAY)}`)).toBe('IB day Mon 2026-12-14: +2 fills, bought 7 sh, 1 assumed order settled as not filled');
    expect(text('xReviewConfirm')).toBe('Confirm checked (3)');
  });

  it('the footer says how many already-booked rows are cleared, unticked rows stay and lines book twice', async () => {
    await open([G], { adapter: adapter() });
    expect(text('xReviewFootRest')).toBe('1 row already booked is cleared from waiting · 2 unticked rows stay waiting');
    await click(boxOf('R4'));
    expect(text('xReviewFootRest')).toBe('1 row already booked is cleared from waiting · 2 unticked rows stay waiting · ⚠ 1 line would book the same order twice');
    expect(byId('xReviewFootTwice').className).toContain('text-warning');
    await click(boxOf('L3'));
    expect(text('xReviewFootRest')).toContain('3 unticked rows stay waiting');
  });

  it('Confirm checked opens the step; Confirm posts one body per run in run order', async () => {
    await open([M, G], { adapter: adapter() });
    await click(byId('xReviewConfirm'));
    expect(byId('confirmCheckedStep').closest('[role="dialog"]')).not.toBeNull();
    expect(server.presses).toEqual([]);
    // Back closes the step and sends nothing.
    await click(byId('confirmCheckedBack'));
    expect(query('confirmCheckedStep')).toBeNull();
    expect(server.presses).toEqual([]);
    server.groups = [];
    await confirm();
    expect(server.presses.map((p) => p.runId)).toEqual([5, 9]);
    expect(server.presses[0]!.body).toEqual({
      groups: [{ day: '2026-12-08', side: 'buy', version: G.version, take: [{ key: 'L2' }, { key: 'L3' }], delete: ['R4'], settle: null, keep: [] }],
    });
    expect(server.presses[1]!.body.groups[0]).toMatchObject({ day: '2026-12-10', take: [{ key: 'C7' }, { key: 'L12' }], delete: ['R10', 'R11'] });
    // The step is gone, the view was read again once and the page was told once.
    expect(query('confirmCheckedStep')).toBeNull();
    expect(server.reads).toBe(1);
    expect(server.pressed).toBe(1);
    expect(text('xReviewEmpty')).toBe('Nothing is waiting for review.');
  });

  it('a refused day keeps its ticks and shows its reason on the failing line and held on the others', async () => {
    await open([G], { adapter: adapter() });
    await click(boxOf('R2'));
    const refused = [
      { key: 'L3', error: 'vr-oversell' },
      ...['L2', 'R4', 'R2'].map((key) => ({ key, error: 'pending-day-held', by: 'L3' })),
    ];
    server.answers = [{ days: [dayResult('2026-12-08', [G.key], 'refused', { error: 'vr-oversell', refused })], ask: null }];
    server.groups = [{ ...G }];
    await confirm();
    expect(ticked(G)).toEqual(['L2', 'L3', 'R2', 'R4']);
    const failed = byId(`xReviewError-${id('L3')}`);
    expect(failed.getAttribute('role')).toBe('alert');
    expect(failed.textContent).toBe('refused: vr-oversell');
    expect(text(`xReviewHeld-${id('L2')}`)).toBe(HELD);
    expect(text(`xReviewHeld-${id('R2')}`)).toBe(HELD);
    expect(text('confirmCheckedDay-5-2026-12-08')).toBe('2026-12-08: Refused · refused: vr-oversell');
    // The owner mends the row: the day reads differently, its ticks stay until the next press and the old reason goes.
    server.groups = [withVersion(G, 'ffffffffffffffff')];
    await act(() => server.reread());
    expect(ticked(G)).toEqual(['L2', 'L3', 'R2', 'R4']);
    expect(query(`xReviewError-${id('L3')}`)).toBeNull();
    expect(query(`xReviewHeld-${id('L2')}`)).toBeNull();
  });

  it('a stale day is read again and reopens with New and Updates', async () => {
    await open([G], { adapter: adapter() });
    await click(boxOf('R2'));
    await click(boxOf('L3'));
    expect(ticked(G)).toEqual(['L2', 'R2', 'R4']);
    server.answers = [{ days: [dayResult('2026-12-08', [G.key], 'stale')], ask: null }];
    server.groups = [withVersion(G, 'ffffffffffffffff')];
    await confirm();
    expect(server.reads).toBe(1);
    expect(ticked(G)).toEqual(['L2', 'L3', 'R4']);
    expect(text('confirmCheckedDay-5-2026-12-08')).toBe('2026-12-08: Changed: read again');
  });

  it('a 409 of one run is shown on its head and the next run is still pressed', async () => {
    await open([G, M], { adapter: adapter(), heads: { 5: null, 9: null } });
    server.answers = [new ApiError(409, 'run-closed'), { days: [dayResult('2026-12-10', [M.key], 'done', { applied: 2 })], ask: null }];
    server.groups = [{ ...G }];
    await confirm();
    expect(server.presses.map((p) => p.runId)).toEqual([5, 9]);
    const onHead = byId('xReviewRunError-5');
    expect(byId('xReviewRun-5').contains(onHead)).toBe(true);
    expect(onHead.getAttribute('role')).toBe('alert');
    expect(onHead.textContent).toBe('refused: run-closed');
    // Nothing of the refused run was written: its ticks are as they were.
    expect(ticked(G)).toEqual(['L2', 'L3', 'R4']);
    expect(text('confirmCheckedRunError-5')).toBe('VR run #5: refused: run-closed');
    expect(text('confirmCheckedDay-9-2026-12-10')).toBe('VR run #9 · 2026-12-10: Done · 2 applied');
  });

  it('a 500 says Some of it may have been booked.', async () => {
    await open([G], { adapter: adapter() });
    server.answers = [new ApiError(500, 'boom' as never)];
    await confirm();
    expect(text('confirmCheckedRunError-5')).toBe(`${en.errServer.replace('{code}', 'boom')} Some of it may have been booked.`);
    expect(server.reads).toBe(1);
    // An answer that never came is as much in doubt.
    server.answers = [new NetworkError('offline')];
    await confirm();
    expect(text('confirmCheckedRunError-5')).toBe(`${en.errNetwork} Some of it may have been booked.`);
  });

  it('an ask reads the view again, asks the adapter and presses that run again with accept naming the asking day; null keeps the ticks and sends nothing', async () => {
    const [D10, D11, D14] = [IB_FLAGGED_DAY, IB_NOTHING_DAY, IB_ASSUMED_DAY];
    const ask: IbAskWire = { day: D11.day, kind: 'early-loss', dates: ['2026-12-09'] };
    const first = { days: [dayResult(D10.day, [D10.key], 'done', { settled: 1 }), dayResult(D11.day, [D11.key], 'not-run'), dayResult(D14.day, [D14.key], 'not-run')], ask };
    const asked: { ask: IbAskWire; reads: number }[] = [];
    let answer: { day: string; acceptEarlyLoss: true } | null = { day: D11.day, acceptEarlyLoss: true };
    const ib = adapter({
      strategy: 'ib',
      askAccept: async (a) => {
        asked.push({ ask: a, reads: server.reads });
        server.groups = [];
        return answer;
      },
    });
    await open([D10, D11, D14], { adapter: ib });
    await click(boxOf('N', D10));
    server.answers = [first, { days: [dayResult(D11.day, [D11.key], 'done', { settled: 1 }), dayResult(D14.day, [D14.key], 'done', { booked: 2, settled: 1 })], ask: null }];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    // The view was read before the question, and the second press carries the answer and the ticks as they were.
    expect(asked).toEqual([{ ask, reads: 1 }]);
    expect(server.presses).toHaveLength(2);
    expect(server.presses[0]!.body.groups.map((g) => g.settle)).toEqual([{ filled: [] }, { filled: [] }, { filled: [0, 1] }]);
    expect('accept' in server.presses[0]!.body).toBe(false);
    expect(server.presses[1]!.body).toEqual({
      groups: [
        { day: D11.day, side: null, version: D11.version, take: [], delete: [], settle: { filled: [] }, keep: [] },
        { day: D14.day, side: null, version: D14.version, take: [], delete: [], settle: { filled: [0, 1] }, keep: [] },
      ],
      accept: { day: D11.day, acceptEarlyLoss: true },
    });
    expect(server.reads).toBe(2);
    expect(server.pressed).toBe(1);
    expect(text(`confirmCheckedDay-7-${D10.day}`)).toBe('2026-12-10: Done · day settled');
    expect(text(`confirmCheckedDay-7-${D14.day}`)).toBe('2026-12-14: Done · 2 booked · day settled');
    page.unmount();

    // The owner backs out of the question: nothing more is sent and the ticks stay.
    answer = null;
    asked.length = 0;
    await open([D10, D11, D14], { adapter: adapter({ strategy: 'ib', askAccept: async (a) => (asked.push({ ask: a, reads: server.reads }), answer) }) });
    server.answers = [{ ...first, days: first.days.slice(1) }];
    server.groups = [{ ...D10 }, { ...D11 }, { ...D14 }];
    await confirm();
    expect(asked).toHaveLength(1);
    expect(server.presses).toHaveLength(1);
    expect(ticked(D11)).toEqual(['N']);
    expect(ticked(D14)).toEqual(['A0', 'A1']);
    expect(text(`confirmCheckedDay-7-${D11.day}`)).toBe('2026-12-11: Not run');
    expect((byId('xReviewConfirm') as HTMLButtonElement).disabled).toBe(false);
  });

  it('the result lists each day done, refused, stale or not run with its counts', async () => {
    await open([G], { adapter: adapter() });
    server.answers = [{
      days: [
        dayResult('2026-12-08', [G.key], 'done', { booked: 2, deleted: 1, cleared: 1 }),
        // A refused day with no named line says the day's own code.
        dayResult('2026-12-09', ['2026-12-09:buy'], 'refused', { error: 'vr-run-busy' }),
        dayResult('2026-12-10', ['2026-12-10:buy'], 'stale'),
        dayResult('2026-12-11', ['2026-12-11:buy'], 'not-run'),
      ],
      ask: null,
    }];
    await confirm();
    expect(byId('confirmCheckedResult').getAttribute('role')).toBe('status');
    expect([...byId('confirmCheckedResult').querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      '2026-12-08: Done · 2 booked · 1 deleted · 1 cleared',
      '2026-12-09: Refused · refused: vr-run-busy',
      '2026-12-10: Changed: read again',
      '2026-12-11: Not run',
    ]);
    expect(byId('confirmCheckedDay-5-2026-12-09').getAttribute('data-status')).toBe('refused');
  });

  it('every button is disabled while the view is read again', async () => {
    await open([G, IB_NOTHING_DAY], { adapter: adapter(), reading: true });
    const controls = [...byId('xReview').querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')];
    expect(controls.length).toBeGreaterThan(20);
    expect(controls.filter((c) => !c.disabled).map((c) => c.getAttribute('data-testid'))).toEqual([]);
    expect(controls.map((c) => c.getAttribute('data-testid'))).toContain('xReviewConfirm');
  });
});
