// A group of the pending review: its head, band and column heads, its own buttons, an IB assumed day's rows, and what a refused day leaves on
// its lines.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { pendingReviewKit } from '../../testing/pendingReviewKit';
import { IB_ASSUMED_DAY, IB_FLAGGED_DAY, IB_NOTHING_DAY, MR_CORRECTION_DAY, OWNER_EXAMPLE, groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';
import type { RefusedKeyWire, ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const kit = await pendingReviewKit();
const { d, Host, stubAdapter, mount, byId, query, box, click } = kit;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const G = OWNER_EXAMPLE;
const gid = (g: ViewGroupWire) => `${g.runId}-${g.key}`;
const id = (key: string, g: ViewGroupWire = G) => `${g.key}#${key}`;
const boxOf = (key: string, g: ViewGroupWire = G) => box(`xReviewBox-${id(key, g)}`);
/** The sells of the owner's day: one new row. */
const SELLS = groupWire('2026-12-08:sell', 5, {
  shots: [{ ordinal: 1, captureId: 11, rows: 1 }],
  lines: [lineWire('new', sideWire('L9', { side: 'sell', shot: 1, shares: 2, price: myr('32.40'), orderPrice: myr('32.40'), orderedShares: 4 }), null)],
});

describe('PendingReviewGroup', () => {
  afterEach(() => kit.unmount());

  it('the head shows the side, the ticker, the weekday and date, the screenshot rows by shot, the counts by kind and the sort note', async () => {
    await mount(d(Host, { groups: [G, SELLS], adapter: stubAdapter({ ticker: (g) => `T${g.runId}` }), narrow: false }));
    expect(byId(`xReviewGroupHead-${gid(G)}`).textContent).toBe('Buy T5 · Tue 2026-12-08');
    expect(byId(`xReviewGroupInfo-${gid(G)}`).textContent).toBe('5 screenshot rows · shot 1: 3 rows · shot 2: 2 rows');
    expect(byId(`xReviewGroupCounts-${gid(G)}`).textContent).toBe('1 Same · 1 Update · 1 Differs · 2 New · 2 Booked only · Buys: highest price first');
    expect(byId(`xReviewGroupHead-${gid(SELLS)}`).textContent).toBe('Sell T5 · Tue 2026-12-08');
    expect(byId(`xReviewGroupInfo-${gid(SELLS)}`).textContent).toBe('1 screenshot row · shot 1: 1 row');
    expect(byId(`xReviewGroupCounts-${gid(SELLS)}`).textContent).toBe('1 New · Sells: lowest price first');
    // A partial fill reads "filled / ordered".
    expect(byId(`xReviewSide-${id('L9', SELLS)}`).querySelector('[data-fig="shares"]')!.textContent).toBe('2 / 4');
    kit.unmount();
    // An adapter that names no ticker leaves the day.
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    expect(byId(`xReviewGroupHead-${gid(G)}`).textContent).toBe('Buy Tue 2026-12-08');
  });

  it("an IB day says so, sorts both sides and shows the adapter's head", async () => {
    const adapter = stubAdapter({ strategy: 'ib', groupHead: (g) => d('p', { 'data-testid': `head-${g.day}` }, 'close $44.39 · high $45.00') });
    await mount(d(Host, { groups: [IB_ASSUMED_DAY], adapter, narrow: false }));
    const g = IB_ASSUMED_DAY;
    expect(byId(`xReviewGroupHead-${gid(g)}`).textContent).toBe('IB day Mon 2026-12-14');
    expect(query(`xReviewGroupInfo-${gid(g)}`)).toBeNull();
    expect(byId(`xReviewGroupCounts-${gid(g)}`).textContent).toBe('3 New · Buys: highest price first · Sells: lowest price first');
    expect(byId(`xReviewGroup-${gid(g)}`).contains(byId('head-2026-12-14'))).toBe(true);
    // Each line names its side and its order; the note says what the close says.
    const order = (key: string) => byId(`xReviewSide-${id(key, g)}`).querySelector('[data-fig="order"]')!.textContent;
    expect(order('A0')).toBe('Buy MOC');
    expect(order('A1')).toBe('Buy LOC $44.00');
    expect(order('A2')).toBe('Sell LMT $47.00');
    expect(byId(`xReviewNote-${id('A0', g)}`).textContent).toBe('at close');
    expect(byId(`xReviewNote-${id('A1', g)}`).textContent).toBe('close ≤ limit');
    expect(byId(`xReviewNote-${id('A2', g)}`).textContent).toBe('high < limit');
    expect(byId(`xReviewSide-${id('A0', g)}`).textContent).toContain('assumed');
    // New is on: the orders the close says filled are ticked, the other is not.
    expect([boxOf('A0', g).checked, boxOf('A1', g).checked, boxOf('A2', g).checked]).toEqual([true, true, false]);
    expect(byId(`xReviewOut-${id('A0', g)}`).textContent).toBe('books it as filled');
    expect(byId(`xReviewOut-${id('A2', g)}`).textContent).toBe('did not fill');
  });

  it('the band counts both columns, and the column heads follow the strategy', async () => {
    const heads = (g: ViewGroupWire) => [...byId(`xReviewHeads-${gid(g)}`).querySelectorAll('[data-col]')].map((el) => el.textContent);
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    expect([...byId(`xReviewBand-${gid(G)}`).children].map((c) => c.textContent)).toEqual(['Screenshots (take) · 5 rows', 'Match', 'Booked (delete) · 5 fills']);
    expect(heads(G)).toEqual(['Shot', 'Order', 'Filled / ordered', 'Fill', 'Fee', 'Order', 'Shares', 'Fill', 'Fee', 'From']);
    kit.unmount();

    await mount(d(Host, { groups: [MR_CORRECTION_DAY], adapter: stubAdapter({ strategy: 'mr' }), narrow: false }));
    expect(heads(MR_CORRECTION_DAY).slice(5)).toEqual(['Order', 'Shares', 'Fill', 'Fee', 'Bucket']);
    expect(byId(`xReviewSide-${id('R10', MR_CORRECTION_DAY)}`).textContent).toContain('Bucket 3');
    kit.unmount();

    await mount(d(Host, { groups: [IB_ASSUMED_DAY], adapter: stubAdapter({ strategy: 'ib' }), narrow: false }));
    expect([...byId(`xReviewBand-${gid(IB_ASSUMED_DAY)}`).children].map((c) => c.textContent)).toEqual([
      'Screenshots (take) · 3 assumed orders', 'Match', 'Booked (delete) · 0 fills',
    ]);
    expect(heads(IB_ASSUMED_DAY).slice(0, 5)).toEqual(['Source', 'Order', 'Shares', 'Fill', 'Fee']);
    kit.unmount();

    // Narrow: one set of columns, and the band is a short key of the two tints.
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: true }));
    expect(heads(G)).toEqual(['Order', 'Shares', 'Fill', 'Fee']);
    expect([...byId(`xReviewBand-${gid(G)}`).children].map((c) => c.textContent)).toEqual(['Screenshots (take) · 5 rows', 'Booked (delete) · 5 fills']);
  });

  it("the group's buttons act on their group only", async () => {
    await mount(d(Host, { groups: [G, SELLS], adapter: stubAdapter(), narrow: false, start: new Set<string>() }));
    const link = (name: string, g: ViewGroupWire) => byId(`xReviewGroup${name}-${gid(g)}`) as HTMLButtonElement;
    expect(link('Toggle-new', G).textContent).toContain('New (1)');
    expect(link('Toggle-new', SELLS).textContent).toContain('New (1)');
    expect(link('Toggle-updates', SELLS).disabled).toBe(true);
    await click(link('Toggle-differs', G));
    expect([boxOf('L1').checked, boxOf('R1').checked]).toEqual([true, true]);
    expect(byId('pendingReviewSaid').textContent).toBe('pressed differs in 2026-12-08:buy');
    expect(byId('pendingReviewToggle-differs').getAttribute('aria-pressed')).toBe('true');
    await click(link('Match', G));
    expect(['L1', 'R1', 'R2', 'R3', 'L2', 'R4', 'L3'].every((key) => boxOf(key).checked)).toBe(true);
    expect(boxOf('L5').checked).toBe(false);
    expect(boxOf('L9', SELLS).checked).toBe(false);
    expect(byId('pendingReviewToggle-new').getAttribute('aria-pressed')).toBe('mixed');
    await click(link('Toggle-new', SELLS));
    expect(boxOf('L9', SELLS).checked).toBe(true);
    await click(link('Clear', G));
    expect(document.querySelectorAll(`[data-testid="xReviewGroup-${gid(G)}"] input:checked`).length).toBe(0);
    expect(boxOf('L9', SELLS).checked).toBe(true);
  });

  it('an assumed day ends with the Nothing filled box, exclusive with its orders', async () => {
    const g = IB_NOTHING_DAY;
    await mount(d(Host, { groups: [g, IB_FLAGGED_DAY], adapter: stubAdapter({ strategy: 'ib' }), narrow: false }));
    // New is on, and this day's close says nothing filled.
    expect(boxOf('N', g).checked).toBe(true);
    expect(byId(`xReviewSide-${id('N', g)}`).textContent).toContain('Nothing filled');
    expect(byId(`xReviewSide-${id('N', g)}`).getAttribute('data-on')).toBe('true');
    expect(byId(`xReviewOut-${id('N', g)}`).textContent).toBe('settles the day with nothing filled');
    expect(byId(`xReviewOut-${id('A0', g)}`).textContent).toBe('did not fill');
    const lines = [...byId(`xReviewGroup-${gid(g)}`).querySelectorAll('[role="group"][data-testid^="xReviewLine-"]')].map((el) => el.getAttribute('data-testid'));
    expect(lines).toEqual(['A0', 'A1', 'N'].map((key) => `xReviewLine-${id(key, g)}`));
    // Ticking an order unticks it; with an order ticked it says nothing.
    await click(byId(`xReviewSide-${id('A0', g)}`));
    expect([boxOf('A0', g).checked, boxOf('N', g).checked]).toEqual([true, false]);
    expect(query(`xReviewOut-${id('N', g)}`)).toBeNull();
    await click(byId(`xReviewSide-${id('N', g)}`));
    expect([boxOf('A0', g).checked, boxOf('N', g).checked]).toEqual([false, true]);
    // A flagged day's box is hand only, and says why.
    expect(boxOf('N', IB_FLAGGED_DAY).checked).toBe(false);
    expect(boxOf('N', IB_FLAGGED_DAY).disabled).toBe(false);
    expect(byId(`xReviewWhy-${id('N', IB_FLAGGED_DAY)}`).textContent).toBe('the close does not say it filled: tick it by hand');
    expect(byId(`xReviewOut-${id('N', IB_FLAGGED_DAY)}`).textContent).toBe('stays assumed');
    // A day with screenshot rows has no such box.
    expect(query(`xReviewBox-${id('N')}`)).toBeNull();
  });

  it("a refused line shows its worded reason as an alert; the day's other ticked lines name the line that held them", async () => {
    const refused = new Map<string, RefusedKeyWire>([
      [id('L3'), { key: 'L3', error: 'vr-fill-date', on: '2026-12-08' }],
      [id('L2'), { key: 'L2', error: 'pending-day-held', by: 'L3' }],
      [id('R4'), { key: 'R4', error: 'pending-day-held', by: 'L3' }],
      [id('L9', SELLS), { key: 'L9', error: 'pending-day-held', by: 'L3' }],
      // A line with one box held and the other refused for itself shows its own reason.
      [id('L1'), { key: 'L1', error: 'pending-day-held', by: 'L3' }],
      [id('R1'), { key: 'R1', error: 'vr-fill-gone' }],
    ]);
    const seen: RefusedKeyWire[] = [];
    const adapter = stubAdapter({ errorText: (code, r) => (seen.push(r), `refused: ${code} on ${r.on ?? '?'}`) });
    await mount(d(Host, { groups: [G, SELLS], adapter, narrow: false, refused }));
    const failed = byId(`xReviewError-${id('L3')}`);
    expect(failed.getAttribute('role')).toBe('alert');
    expect(failed.textContent).toBe('refused: vr-fill-date on 2026-12-08');
    expect(byId(`xReviewLine-${id('L3')}`).contains(failed)).toBe(true);
    // Only a failing key is worded by the adapter.
    expect([...new Set(seen.map((r) => r.key))].sort()).toEqual(['L3', 'R1']);
    expect(byId(`xReviewError-${id('L1')}`).textContent).toBe('refused: vr-fill-gone on ?');
    expect(query(`xReviewHeld-${id('L1')}`)).toBeNull();
    // The other ticked lines of the day, in its other group too, went unwritten with it.
    for (const [lineKey, g] of [['L2', G], ['L9', SELLS]] as const) {
      const held = byId(`xReviewHeld-${id(lineKey, g)}`);
      expect(held.textContent).toBe('not written: Buy 3 @ $30.10 of the same day was refused (a day goes through whole)');
      expect(held.getAttribute('role')).toBeNull();
    }
    expect(document.querySelectorAll('[role="alert"]').length).toBe(2);
    expect(query(`xReviewError-${id('R2')}`)).toBeNull();
    expect(query(`xReviewHeld-${id('R2')}`)).toBeNull();
    kit.unmount();

    // A refused "Nothing filled" is worded on its own row; a held line whose holder is not shown takes the adapter's words.
    const g = IB_NOTHING_DAY;
    const ib = new Map<string, RefusedKeyWire>([
      [id('N', g), { key: 'N', error: 'ib-settle-oldest-first' }],
      [id('A0', IB_FLAGGED_DAY), { key: 'A0', error: 'pending-day-held', by: 'A9' }],
    ]);
    await mount(d(Host, { groups: [g, IB_FLAGGED_DAY], adapter: stubAdapter({ strategy: 'ib' }), narrow: false, refused: ib }));
    expect(byId(`xReviewError-${id('N', g)}`).getAttribute('role')).toBe('alert');
    expect(byId(`xReviewError-${id('N', g)}`).textContent).toBe('refused: ib-settle-oldest-first');
    expect(byId(`xReviewHeld-${id('A0', IB_FLAGGED_DAY)}`).textContent).toBe('refused: pending-day-held');
  });

  it('busy disables every box and button', async () => {
    await mount(d(Host, { groups: [G, IB_NOTHING_DAY], adapter: stubAdapter(), narrow: false, busy: true }));
    const controls = [...document.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')];
    expect(controls.length).toBeGreaterThan(20);
    expect(controls.filter((c) => !c.disabled).map((c) => c.getAttribute('data-testid'))).toEqual([]);
    // A click on a side ticks nothing while busy.
    expect(boxOf('L1').checked).toBe(false);
    await click(byId(`xReviewSide-${id('L1')}`));
    expect(boxOf('L1').checked).toBe(false);
  });
});
