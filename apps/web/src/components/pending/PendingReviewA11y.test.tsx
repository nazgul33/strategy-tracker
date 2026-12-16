// The pending review for a screen reader and a keyboard (spec D34): every box named and described, the toggles' pressed states, the regions and
// the order the Tab key walks.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { pendingReviewKit } from '../../testing/pendingReviewKit';
import { IB_ASSUMED_DAY, IB_FLAGGED_DAY, MR_CORRECTION_DAY, OWNER_EXAMPLE, groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';
import type { ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const kit = await pendingReviewKit();
const { d, Host, stubAdapter, mount, byId, box, click, describedBy, labelledBy } = kit;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const G = OWNER_EXAMPLE;
const id = (key: string, g: ViewGroupWire = G) => `${g.key}#${key}`;
const boxOf = (key: string, g: ViewGroupWire = G) => box(`xReviewBox-${id(key, g)}`);

/** A VR buy day whose one line pairs a row of shot 2 with a typed fill. */
const NAMED_DAY = groupWire('2026-12-08:buy', 5, {
  lines: [
    lineWire(
      'differs',
      sideWire('L21', { shares: 3, price: myr('44.39'), orderPrice: myr('44.39'), shot: 2 }),
      sideWire('R31', { shares: 3, price: myr('44.39'), source: 'typed' }),
      { apart: '0' },
    ),
  ],
});

describe('the pending review, accessibility', () => {
  afterEach(() => kit.unmount());

  it('every box is labelled with its action and fill', async () => {
    await mount(d(Host, { groups: [NAMED_DAY], adapter: stubAdapter(), narrow: false }));
    expect(boxOf('L21', NAMED_DAY).getAttribute('aria-label')).toBe('Take: Buy 3 @ $44.39 on 2026-12-08 (shot 2)');
    expect(boxOf('R31', NAMED_DAY).getAttribute('aria-label')).toBe('Delete booked fill: Buy 3 @ $44.39 on 2026-12-08 (typed)');
    kit.unmount();

    await mount(d(Host, { groups: [IB_ASSUMED_DAY, MR_CORRECTION_DAY], adapter: stubAdapter({ strategy: 'ib' }), narrow: false }));
    expect(boxOf('A0', IB_ASSUMED_DAY).getAttribute('aria-label')).toBe('Book as filled: Buy 4 MOC on 2026-12-14');
    expect(boxOf('A1', IB_ASSUMED_DAY).getAttribute('aria-label')).toBe('Book as filled: Buy 3 LOC $44.00 on 2026-12-14');
    expect(boxOf('A2', IB_ASSUMED_DAY).getAttribute('aria-label')).toBe('Book as filled: Sell 4 LMT $47.00 on 2026-12-14');
    expect(boxOf('N', IB_ASSUMED_DAY).getAttribute('aria-label')).toBe('Nothing filled on 2026-12-14');
    // A correction and a bucket are named as what they are.
    expect(boxOf('C7', MR_CORRECTION_DAY).getAttribute('aria-label')).toBe('Take: Buy 6 @ $20.00 on 2026-12-10 (correction)');
    expect(boxOf('R10', MR_CORRECTION_DAY).getAttribute('aria-label')).toBe('Delete booked fill: Buy 5 @ $20.00 on 2026-12-10 (Bucket 3)');
    // No two boxes of the view share a label.
    const labels = [...document.querySelectorAll('input[type="checkbox"]')].map((el) => el.getAttribute('aria-label'));
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('every box is described by its outcome and, when greyed or hand only, its reason', async () => {
    await mount(d(Host, { groups: [G, MR_CORRECTION_DAY, IB_FLAGGED_DAY, IB_ASSUMED_DAY], adapter: stubAdapter(), narrow: false, start: new Set<string>() }));
    expect(describedBy(boxOf('L2'))).toEqual(['keeps the booked fill']);
    expect(describedBy(boxOf('R4'))).toEqual(['keeps the booked fill']);
    expect(describedBy(boxOf('L3'))).toEqual(['stays waiting']);
    // hand only
    expect(describedBy(boxOf('L5'))).toEqual(['hand tick only', 'possible duplicate: tick it by hand']);
    expect(describedBy(boxOf('A0', IB_FLAGGED_DAY))).toEqual(['stays assumed', 'the close does not say it filled: tick it by hand']);
    expect(describedBy(boxOf('N', IB_FLAGGED_DAY))).toEqual(['stays assumed', 'the close does not say it filled: tick it by hand']);
    // greyed
    expect(describedBy(boxOf('R13', MR_CORRECTION_DAY))).toEqual(['stays booked', "can't delete: not the newest fill of bucket 2"]);
    expect(describedBy(boxOf('R11', MR_CORRECTION_DAY))).toEqual([
      'keeps the booked fill',
      "can't delete alone: not the newest fill of bucket 4; it goes with the left box",
    ]);
    expect(describedBy(boxOf('L4'))).toEqual(['already booked']);
    // The description follows the ticks.
    await click(boxOf('L2'));
    expect(describedBy(boxOf('L2'))).toEqual(['books it twice']);
    expect(describedBy(boxOf('R4'))).toEqual(['books it twice']);
    // With an order ticked, "Nothing filled" has nothing to say; ticked, it says what it settles.
    expect(describedBy(boxOf('N', IB_ASSUMED_DAY))).toEqual(['stays assumed']);
    await click(boxOf('A0', IB_ASSUMED_DAY));
    expect(describedBy(boxOf('N', IB_ASSUMED_DAY))).toEqual([]);
    expect(describedBy(boxOf('A2', IB_ASSUMED_DAY))).toEqual(['did not fill', 'the close does not say it filled: tick it by hand']);
    await click(boxOf('N', IB_ASSUMED_DAY));
    expect(describedBy(boxOf('N', IB_ASSUMED_DAY))).toEqual(['settles the day with nothing filled']);
    expect(boxOf('A0', IB_ASSUMED_DAY).checked).toBe(false);
  });

  it('toggles carry aria-pressed true, false and mixed, and the word mixed', async () => {
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    const top = (cat: string) => byId(`pendingReviewToggle-${cat}`) as HTMLButtonElement;
    const link = (cat: string) => byId(`xReviewGroupToggle-${cat}-5-${G.key}`) as HTMLButtonElement;
    for (const toggle of [top, link]) {
      expect(toggle('new').getAttribute('aria-pressed')).toBe('true');
      expect(toggle('updates').getAttribute('aria-pressed')).toBe('true');
      expect(toggle('differs').getAttribute('aria-pressed')).toBe('false');
      expect(toggle('bookedOnly').getAttribute('aria-pressed')).toBe('false');
      expect(toggle('updates').textContent).not.toContain('mixed');
    }
    // One box of the update line unticked by hand: neither on nor off.
    await click(boxOf('R4'));
    for (const toggle of [top, link]) {
      expect(toggle('updates').getAttribute('aria-pressed')).toBe('mixed');
      expect(toggle('updates').textContent).toContain('Updates (1)');
      expect(toggle('updates').textContent).toContain('mixed');
      expect(toggle('new').getAttribute('aria-pressed')).toBe('true');
    }
    // Pressing a mixed toggle ticks its category.
    await click(top('updates'));
    expect(top('updates').getAttribute('aria-pressed')).toBe('true');
    expect(boxOf('R4').checked).toBe(true);
    // A toggle with nothing to tick is disabled.
    kit.unmount();
    await mount(d(Host, { groups: [IB_FLAGGED_DAY], adapter: stubAdapter({ strategy: 'ib' }), narrow: false }));
    for (const cat of ['new', 'updates', 'differs', 'bookedOnly']) {
      expect(top(cat).disabled).toBe(true);
      expect(top(cat).getAttribute('aria-pressed')).toBe('false');
    }
    expect(top('new').textContent).toContain('New (0)');
  });

  it('a group is a section labelled by its head; a line is a group labelled by its kind', async () => {
    await mount(d(Host, { groups: [G], adapter: stubAdapter({ ticker: () => 'TQQQ' }), narrow: false }));
    const section = byId(`xReviewGroup-5-${G.key}`);
    expect(section.tagName).toBe('SECTION');
    expect(labelledBy(section)).toContain('Buy');
    expect(labelledBy(section)).toContain('TQQQ · Tue 2026-12-08');
    const kinds = G.lines.map((line) => {
      const el = byId(`xReviewLine-${id((line.left ?? line.right)!.key)}`);
      expect(el.getAttribute('role')).toBe('group');
      return labelledBy(el);
    });
    expect(kinds).toEqual(['Differs', 'Booked only', 'Booked only', 'Update', 'New', 'Same', 'New']);
    // The group's own buttons are one set, named with the group: tabbing into it says whose buttons they are.
    const links = byId(`xReviewGroupToggle-new-5-${G.key}`).closest('[role="group"]')!;
    const names = links.getAttribute('aria-labelledby')!.split(' ').map((part) => document.getElementById(part)!.textContent);
    expect(names).toEqual(['This group:', 'Buy TQQQ · Tue 2026-12-08']);
    // The strategy's cells are no group of their own.
    kit.unmount();
    await mount(d(Host, { groups: [G], adapter: stubAdapter({ rowLinks: () => d('button', { type: 'button' }, 'Edit') }), narrow: false }));
    expect(byId(`xReviewSide-${id('L3')}`).querySelector('fieldset')!.getAttribute('role')).toBe('presentation');
  });

  it("the toolbar's said line is aria-live polite", async () => {
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    const said = byId('pendingReviewSaid');
    expect(said.getAttribute('aria-live')).toBe('polite');
    expect(said.textContent).toBe('');
    await click(byId('pendingReviewMatch'));
    expect(said.textContent).toBe('pressed match');
    expect(byId('pendingReviewSaid')).toBe(said);
    await click(byId('pendingReviewClear'));
    expect(said.textContent).toBe('pressed clear');
    expect(document.querySelectorAll('input[type="checkbox"]:checked').length).toBe(0);
  });

  it('tab order reaches every box in column order', async () => {
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    const section = byId(`xReviewGroup-5-${G.key}`);
    const boxes = [...section.querySelectorAll('input[type="checkbox"]')].map((el) => el.getAttribute('data-testid'));
    // Line by line, the left box before the right box.
    expect(boxes).toEqual(['L1', 'R1', 'R2', 'R3', 'L2', 'R4', 'L3', 'L4', 'R5', 'L5'].map((key) => `xReviewBox-${id(key)}`));
    // Nothing takes the focus out of the document order, and nothing but the box is a stop inside a line.
    expect(document.querySelectorAll('[tabindex]').length).toBe(0);
    for (const line of G.lines) {
      const el = byId(`xReviewLine-${id((line.left ?? line.right)!.key)}`);
      expect(el.querySelectorAll('button, a, select').length).toBe(0);
    }
    // The toolbar comes before the groups.
    const all = [...document.querySelectorAll('button, input')];
    expect(all.indexOf(byId('pendingReviewClear'))).toBeLessThan(all.indexOf(boxOf('L1')));
  });
});
