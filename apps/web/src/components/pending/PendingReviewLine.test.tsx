// The lines of the pending review, wide: the middle column, the ticked styles, the highlighted figures, greyed boxes and their reasons, the click
// on a side, the why notes and IB's replaced orders.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { pendingReviewKit } from '../../testing/pendingReviewKit';
import { MR_CORRECTION_DAY, OWNER_EXAMPLE, groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';
import type { TickId } from './pendingTicks';
import type { ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const kit = await pendingReviewKit();
const { PendingReviewLine } = await import('./PendingReviewLine');
const { d, Host, stubAdapter, mount, byId, query, box, click, describedBy } = kit;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const G = OWNER_EXAMPLE;
const id = (key: string, g: ViewGroupWire = G): TickId => `${g.key}#${key}`;
const ticks = (...keys: string[]): Set<TickId> => new Set(keys.map((k) => id(k)));
const fig = (sideKey: string, name: string, g: ViewGroupWire = G): HTMLElement =>
  byId(`xReviewSide-${id(sideKey, g)}`).querySelector<HTMLElement>(`[data-fig="${name}"]`)!;
/** The update line of the owner's example (L2 | R4), alone. */
const updateLine = (on: Set<TickId>) =>
  d(PendingReviewLine, { line: G.lines[3]!, group: G, on, onBox: () => {}, picks: new Map(), onPick: () => {}, adapter: stubAdapter(), narrow: false });

describe('PendingReviewLine', () => {
  afterEach(() => kit.unmount());

  it('renders the kind badge, the note and the outcome in the middle', async () => {
    await mount(updateLine(new Set()));
    expect(byId(`xReviewKind-${id('L2')}`).textContent).toBe('Update');
    expect(byId(`xReviewNote-${id('L2')}`).textContent).toBe('fill +$0.05');
    const out = byId(`xReviewOut-${id('L2')}`);
    expect(out.textContent).toBe('keeps the booked fill');
    expect(out.getAttribute('data-tone')).toBe('dim');
    // The middle sits between the two sides.
    const cells = [...byId(`xReviewLine-${id('L2')}`).children].map((c) => c.getAttribute('data-testid') ?? 'middle');
    expect(cells).toEqual([`xReviewSide-${id('L2')}`, 'middle', `xReviewSide-${id('R4')}`]);
  });

  it('ticking only the left of an update says books it twice in amber', async () => {
    await mount(updateLine(ticks('L2')));
    const out = byId(`xReviewOut-${id('L2')}`);
    expect(out.textContent).toBe('books it twice');
    expect(out.getAttribute('data-tone')).toBe('warn');
    expect(out.parentElement!.className).toContain('text-warning');
  });

  it('a ticked left side gets the taken style, a ticked right side its struck figures', async () => {
    await mount(updateLine(new Set()));
    const left = () => byId(`xReviewSide-${id('L2')}`);
    const right = () => byId(`xReviewSide-${id('R4')}`);
    expect(left().getAttribute('data-on')).toBeNull();
    expect(left().className).toContain('bg-info/[0.07]');
    expect(right().getAttribute('data-on')).toBeNull();
    expect(fig('R4', 'fill').className).not.toContain('line-through');
    kit.unmount();

    await mount(updateLine(ticks('L2', 'R4')));
    expect(left().getAttribute('data-on')).toBe('true');
    expect(left().className).toContain('bg-positive/15');
    expect(left().className).toContain('shadow-[inset_3px_0_0_hsl(var(--positive))]');
    expect(fig('L2', 'fill').className).not.toContain('line-through');
    expect(right().getAttribute('data-on')).toBe('true');
    expect(right().className).toContain('bg-destructive/15');
    for (const name of ['order', 'shares', 'fill', 'fee']) expect(fig('R4', name).className).toContain('line-through');
    expect(byId(`xReviewOut-${id('L2')}`).textContent).toBe('replaces it');
    expect(byId(`xReviewOut-${id('L2')}`).getAttribute('data-tone')).toBe('pos');
  });

  it('the figures that differ on an update or differs line are highlighted', async () => {
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false, start: new Set<string>() }));
    const marked = (key: string) => ['order', 'shares', 'fill', 'fee'].filter((name) => fig(key, name).getAttribute('data-differs') === 'true');
    // update: the same order and shares, another fill price
    expect(marked('L2')).toEqual(['fill']);
    expect(marked('R4')).toEqual(['fill']);
    expect(fig('L2', 'fill').className).toContain('bg-warning/20');
    expect(fig('L2', 'fill').textContent).toBe('$30.50');
    expect(fig('R4', 'fill').textContent).toBe('$30.45');
    // differs: another order, other shares, another fill price; both fees are "auto"
    expect(marked('L1')).toEqual(['order', 'shares', 'fill']);
    expect(marked('R1')).toEqual(['order', 'shares', 'fill']);
    // new, booked only and same lines mark nothing
    for (const key of ['L3', 'R2', 'L4', 'R5']) expect(marked(key)).toEqual([]);
  });

  it('a same line is dimmed and both boxes are disabled with "already booked"', async () => {
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    expect(byId(`xReviewLine-${id('L4')}`).getAttribute('data-kind')).toBe('same');
    for (const key of ['L4', 'R5']) {
      expect(box(`xReviewBox-${id(key)}`).disabled).toBe(true);
      expect(box(`xReviewBox-${id(key)}`).checked).toBe(false);
      expect(box(`xReviewBox-${id(key)}`).title).toBe('already booked');
      expect(describedBy(box(`xReviewBox-${id(key)}`))).toEqual(['already booked']);
      expect(byId(`xReviewSide-${id(key)}`).className).toContain('[&>:not([data-sub])]:opacity-50');
      // The middle already says it: no second "already booked" under the side.
      expect(query(`xReviewWhy-${id(key)}`)).toBeNull();
    }
    expect(byId(`xReviewSide-${id('L2')}`).className).not.toContain('[&>:not([data-sub])]:opacity-50');
    // A click on a greyed side ticks nothing.
    await click(byId(`xReviewSide-${id('L4')}`));
    expect(box(`xReviewBox-${id('L4')}`).checked).toBe(false);
  });

  it("a click anywhere on a side toggles its box; a click inside the adapter's left cells does not", async () => {
    const edited: string[] = [];
    const adapter = stubAdapter({
      leftCells: (side, _line, _g, boxOn, replace, pick, onPick) =>
        d(
          'span',
          { 'data-testid': `cells-${side.key}`, 'data-box-on': String(boxOn), 'data-replace': String(replace), onClick: () => onPick({ bucketIdx: 2, bucketIntent: 'add' }) },
          pick === undefined ? 'no pick' : `bucket ${pick.bucketIdx} ${pick.bucketIntent}`,
        ),
      rowLinks: (side) => d('span', { 'data-testid': `edit-${side.key}`, onClick: () => edited.push(side.key) }, 'Edit'),
    });
    await mount(d(Host, { groups: [G], adapter, narrow: false, start: new Set<string>() }));
    const l3 = () => box(`xReviewBox-${id('L3')}`);
    expect(l3().checked).toBe(false);
    await click(byId(`xReviewSide-${id('L3')}`));
    expect(l3().checked).toBe(true);
    await click(fig('L3', 'fill'));
    expect(l3().checked).toBe(false);
    await click(l3());
    expect(l3().checked).toBe(true);
    expect(byId('cells-L3').getAttribute('data-box-on')).toBe('true');

    // Inside the adapter's cells and links a click is the adapter's own: the box stays, and the pick goes up and comes back down.
    expect(byId('cells-L3').textContent).toBe('no pick');
    await click(byId('cells-L3'));
    expect(l3().checked).toBe(true);
    expect(byId('cells-L3').textContent).toBe('bucket 2 add');
    expect(byId('cells-L2').textContent).toBe('no pick');
    await click(byId('edit-L3'));
    expect(l3().checked).toBe(true);
    expect(edited).toEqual(['L3']);

    // The right side toggles too; both boxes of a line ticked is a replace.
    expect(byId('cells-L2').getAttribute('data-replace')).toBe('false');
    await click(byId(`xReviewSide-${id('L2')}`));
    await click(byId(`xReviewSide-${id('R4')}`));
    expect(box(`xReviewBox-${id('R4')}`).checked).toBe(true);
    expect(byId('cells-L2').getAttribute('data-replace')).toBe('true');
    // The links belong to the left rows only.
    expect(query('edit-R4')).toBeNull();
  });

  const afterToday = async (source: 'broker' | 'screenshot') => {
    const group = groupWire('2026-12-10:buy', 5, {
      lines: [lineWire('new', sideWire('L1', { filledOn: '2026-12-10', source, disabled: 'after-today' }), null)],
    });
    await mount(d(Host, { groups: [group], adapter: stubAdapter(), narrow: false }));
    const side = byId(`xReviewSide-${id('L1', group)}`);
    await click(side);
    return { box: box(`xReviewBox-${id('L1', group)}`), why: byId(`xReviewWhy-${id('L1', group)}`).textContent };
  };

  it('an account fill dated after today says when it can be confirmed, and is still not confirmable', async () => {
    const row = await afterToday('broker');
    expect(row.why).toBe('for trading day 2026-12-10: can be confirmed from 00:00 New York on that day');
    expect(row.box.disabled).toBe(true);
    expect(row.box.checked).toBe(false);
  });

  it('a screenshot fill dated after today still says to edit the date', async () => {
    const row = await afterToday('screenshot');
    expect(row.why).toBe('dated after today: edit the date first');
    expect(row.box.disabled).toBe(true);
    expect(row.box.checked).toBe(false);
  });

  it('a greyed box shows its reason under the side', async () => {
    const M = MR_CORRECTION_DAY;
    await mount(d(Host, { groups: [M, G], adapter: stubAdapter({ strategy: 'mr' }), narrow: false, start: new Set<string>() }));
    // Greyed for good: an older fill of its bucket.
    const r13 = box(`xReviewBox-${id('R13', M)}`);
    expect(r13.disabled).toBe(true);
    expect(byId(`xReviewWhy-${id('R13', M)}`).textContent).toBe("can't delete: not the newest fill of bucket 2");
    expect(byId(`xReviewSide-${id('R13', M)}`).contains(byId(`xReviewWhy-${id('R13', M)}`))).toBe(true);
    expect(byId(`xReviewOut-${id('R13', M)}`).textContent).toBe('stays booked');
    // Greyed while its left box is off: it goes only with it.
    const r11 = () => box(`xReviewBox-${id('R11', M)}`);
    expect(r11().disabled).toBe(true);
    expect(byId(`xReviewWhy-${id('R11', M)}`).textContent).toBe("can't delete alone: not the newest fill of bucket 4; it goes with the left box");
    await click(byId(`xReviewSide-${id('R11', M)}`));
    expect(r11().checked).toBe(false);
    await click(byId(`xReviewSide-${id('L12', M)}`));
    expect(r11().disabled).toBe(false);
    expect(query(`xReviewWhy-${id('R11', M)}`)).toBeNull();
    // A correction's boxes are linked: the left ticks the right, and both apply the change.
    await click(byId(`xReviewSide-${id('C7', M)}`));
    expect(box(`xReviewBox-${id('R10', M)}`).checked).toBe(true);
    expect(byId(`xReviewOut-${id('C7', M)}`).textContent).toBe('applies the change');
    // Hand only is not greyed: the box works, and the side says why no button ticks it.
    expect(box(`xReviewBox-${id('L5')}`).disabled).toBe(false);
    expect(byId(`xReviewWhy-${id('L5')}`).textContent).toBe('possible duplicate: tick it by hand');
    expect(byId(`xReviewOut-${id('L5')}`).textContent).toBe('hand tick only');
    await click(byId(`xReviewSide-${id('L5')}`));
    expect(byId(`xReviewOut-${id('L5')}`).textContent).toBe('may be a duplicate');
    expect(byId(`xReviewOut-${id('L5')}`).getAttribute('data-tone')).toBe('warn');
  });

  it('the why note of a new row names its nearest fill and the pair it would cross', async () => {
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    const why = byId(`xReviewGroupWhy-5-${G.key}`);
    expect(why.textContent).toBe('$30.10 is nearest to $30.90, but that line would cross $30.50 / $30.45, so it stays new.');
    expect(byId(`xReviewGroup-5-${G.key}`).contains(why)).toBe(true);
    expect(query(`xReviewGroupWhy-9-${MR_CORRECTION_DAY.key}`)).toBeNull();
  });

  it('an IB group lists its replaced assumed orders greyed with no box', async () => {
    const day = groupWire('2026-12-11', 7, {
      shots: [{ ordinal: 1, captureId: 31, rows: 1 }],
      lines: [lineWire('new', sideWire('L40', { filledOn: '2026-12-11', shot: 1, shares: 4, price: myr('26.90'), orderPrice: myr('26.95'), orderType: 'loc' }), null)],
      replaced: [
        { side: 'buy', type: 'loc', kind: 'normal', price: myr('26.95'), shares: 4, filled: true },
        { side: 'sell', type: 'limit', kind: 'take-profit', price: myr('29.70'), shares: 54, filled: false },
      ],
      unmatched: [{ side: 'buy', type: 'moc', kind: 'normal', price: null, shares: 2, filled: true }],
    });
    await mount(d(Host, { groups: [day], adapter: stubAdapter({ strategy: 'ib' }), narrow: false }));
    const replaced = byId('xReviewReplaced-7-2026-12-11');
    expect(replaced.querySelector('[data-part="caption"]')!.textContent).toBe('Assumed, replaced by the screenshot rows');
    const rows = [...replaced.querySelectorAll<HTMLElement>('[data-part="order"]')];
    expect(rows.map((r) => r.querySelector('[data-part="was"]')!.textContent)).toEqual(['assumed filled, replaced', 'assumed not filled, replaced']);
    expect(rows[0]!.textContent).toContain('Buy');
    expect(rows[0]!.textContent).toContain('LOC $26.95');
    expect(rows[1]!.textContent).toContain('Sell');
    expect(rows[1]!.textContent).toContain('LMT $29.70');
    expect(rows[1]!.textContent).toContain('54');
    for (const row of rows) expect(row.className).toContain('opacity-50');
    expect(replaced.querySelectorAll('input, button').length).toBe(0);
    // The safeguard of a day a row would settle: the orders assumed filled that no row shows.
    expect(byId('xReviewUnmatched-7-2026-12-11').textContent).toBe('Assumed filled, with no screenshot fill: Buy 2 MOC.');
    // A group with neither has neither.
    kit.unmount();
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    expect(query(`xReviewReplaced-5-${G.key}`)).toBeNull();
    expect(query(`xReviewUnmatched-5-${G.key}`)).toBeNull();
  });
});
