// The pending review under 960 px: one card per line, the folded `same` line, IB's "Nothing filled" card, the toolbar, and the hook that reads
// the width.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { pendingReviewKit, stubMatchMedia } from '../../testing/pendingReviewKit';
import { IB_ASSUMED_DAY, OWNER_EXAMPLE } from '../../testing/pendingView';

GlobalRegistrator.register();

const kit = await pendingReviewKit();
const { useNarrow } = await import('./useNarrow');
const { d, Host, stubAdapter, mount, byId, query, box, click, act } = kit;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const G = OWNER_EXAMPLE;
const id = (key: string) => `${G.key}#${key}`;
const parts = (lineKey: string) => [...byId(`xReviewLine-${id(lineKey)}`).children].map((c) => c.getAttribute('data-testid'));

describe('the pending review on a narrow screen', () => {
  let media: ReturnType<typeof stubMatchMedia>;

  beforeEach(() => {
    media = stubMatchMedia(true);
  });

  afterEach(() => {
    kit.unmount();
    media.restore();
  });

  const narrowView = () => mount(d(Host, { groups: [G], adapter: stubAdapter() }));

  it('each line is one card: strip, then left, then right, each box at the left edge with TAKE or DELETE', async () => {
    await narrowView();
    expect(media.queries).toContain('(max-width: 959px)');
    expect(parts('L2')).toEqual([`xReviewStrip-${id('L2')}`, `xReviewSide-${id('L2')}`, `xReviewSide-${id('R4')}`]);
    // The strip holds what the middle column held.
    const strip = byId(`xReviewStrip-${id('L2')}`);
    expect(strip.contains(byId(`xReviewKind-${id('L2')}`))).toBe(true);
    expect(byId(`xReviewNote-${id('L2')}`).textContent).toBe('fill +$0.05');
    expect(strip.contains(byId(`xReviewOut-${id('L2')}`))).toBe(true);
    expect(byId(`xReviewOut-${id('L2')}`).textContent).toBe('replaces it');
    for (const [key, verb] of [['L2', 'Take'], ['R4', 'Delete']] as const) {
      const side = byId(`xReviewSide-${id(key)}`);
      expect(side.firstElementChild).toBe(box(`xReviewBox-${id(key)}`));
      expect(byId(`xReviewVerb-${id(key)}`).textContent).toBe(verb);
      expect(byId(`xReviewVerb-${id(key)}`).className).toContain('uppercase');
    }
    // One set of columns: both rows list the same figures in the same order, so a difference reads straight down.
    const figures = (key: string) => [...byId(`xReviewSide-${id(key)}`).querySelectorAll('[data-fig]')].map((c) => c.getAttribute('data-fig'));
    expect(figures('L2')).toEqual(['order', 'shares', 'fill', 'fee']);
    expect(figures('R4')).toEqual(figures('L2'));
    expect(byId(`xReviewSide-${id('L2')}`).className).toContain('bg-positive/15');
    // A tap on a row ticks its box, as on a wide screen.
    await click(byId(`xReviewSide-${id('R4')}`));
    expect(box(`xReviewBox-${id('R4')}`).checked).toBe(false);
    expect(byId(`xReviewOut-${id('L2')}`).textContent).toBe('books it twice');
  });

  it('a missing side takes no space', async () => {
    await narrowView();
    expect(parts('L3')).toEqual([`xReviewStrip-${id('L3')}`, `xReviewSide-${id('L3')}`]);
    expect(parts('R2')).toEqual([`xReviewStrip-${id('R2')}`, `xReviewSide-${id('R2')}`]);
    expect(byId(`xReviewGroup-5-${G.key}`).textContent).not.toContain('not booked');
    expect(byId(`xReviewGroup-5-${G.key}`).textContent).not.toContain('not in any screenshot');
    // The wide layout keeps the empty cell, so the three columns line up.
    kit.unmount();
    await mount(d(Host, { groups: [G], adapter: stubAdapter(), narrow: false }));
    expect(byId(`xReviewLine-${id('L3')}`).children.length).toBe(3);
    expect(byId(`xReviewLine-${id('L3')}`).textContent).toContain('not booked');
    expect(byId(`xReviewLine-${id('R2')}`).textContent).toContain('not in any screenshot');
  });

  it('a same line is folded to its strip and opens on a tap', async () => {
    await narrowView();
    const fold = () => byId(`xReviewStrip-${id('L4')}`);
    expect(parts('L4')).toEqual([`xReviewStrip-${id('L4')}`]);
    expect(fold().tagName).toBe('BUTTON');
    expect(fold().getAttribute('aria-expanded')).toBe('false');
    expect(byId(`xReviewKind-${id('L4')}`).textContent).toBe('Same');
    expect(byId(`xReviewNote-${id('L4')}`).textContent).toBe('Buy 1 @ $29.90');
    expect(byId(`xReviewOut-${id('L4')}`).textContent).toBe('already booked');
    expect(query(`xReviewBox-${id('L4')}`)).toBeNull();

    await click(fold());
    expect(fold().getAttribute('aria-expanded')).toBe('true');
    expect(parts('L4')).toEqual([`xReviewStrip-${id('L4')}`, `xReviewSide-${id('L4')}`, `xReviewSide-${id('R5')}`]);
    expect(box(`xReviewBox-${id('L4')}`).disabled).toBe(true);
    expect(box(`xReviewBox-${id('R5')}`).disabled).toBe(true);

    await click(fold());
    expect(parts('L4')).toEqual([`xReviewStrip-${id('L4')}`]);
    // Only a same line folds.
    expect(byId(`xReviewStrip-${id('L2')}`).tagName).toBe('DIV');
  });

  it('"Nothing filled" is a card like the others: its strip, kept while it has nothing to say, over its row with TAKE', async () => {
    const A = IB_ASSUMED_DAY;
    const n = `${A.key}#N`;
    await mount(d(Host, { groups: [A], adapter: stubAdapter({ strategy: 'ib' }), start: new Set<string>() }));
    const card = () => [...byId(`xReviewLine-${n}`).children].map((c) => c.getAttribute('data-testid'));
    expect(card()).toEqual([`xReviewStrip-${n}`, `xReviewSide-${n}`]);
    expect(byId(`xReviewStrip-${n}`).textContent).toContain('stays assumed');
    expect(byId(`xReviewSide-${n}`).firstElementChild).toBe(box(`xReviewBox-${n}`));
    expect(byId(`xReviewVerb-${n}`).textContent).toBe('Take');
    // With an order ticked the row has nothing to say: the strip stays, so the card keeps its shape.
    await click(box(`xReviewBox-${A.key}#A0`));
    expect(card()).toEqual([`xReviewStrip-${n}`, `xReviewSide-${n}`]);
    expect(query(`xReviewOut-${n}`)).toBeNull();
    // Wide, it has no verb: the column it stands in says what a tick does.
    kit.unmount();
    await mount(d(Host, { groups: [A], adapter: stubAdapter({ strategy: 'ib' }), narrow: false }));
    expect(query(`xReviewVerb-${n}`)).toBeNull();
    expect(query(`xReviewStrip-${n}`)).toBeNull();
  });

  it('the toolbar keeps its counts and states', async () => {
    await narrowView();
    const toggle = (cat: string) => byId(`pendingReviewToggle-${cat}`);
    expect(toggle('new').textContent).toContain('New (1)');
    expect(toggle('updates').textContent).toContain('Updates (1)');
    expect(toggle('differs').textContent).toContain('Differs (1)');
    expect(toggle('bookedOnly').textContent).toContain('Booked only (2)');
    expect(['new', 'updates', 'differs', 'bookedOnly'].map((c) => toggle(c).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false', 'false']);
    // It scrolls sideways instead of wrapping, and no button shrinks.
    expect(byId('pendingReviewTools').className).toContain('overflow-x-auto');
    expect(toggle('new').className).toContain('shrink-0');
    await click(toggle('bookedOnly'));
    expect(toggle('bookedOnly').getAttribute('aria-pressed')).toBe('true');
    expect(box(`xReviewBox-${id('R2')}`).checked).toBe(true);
    expect(box(`xReviewBox-${id('R3')}`).checked).toBe(true);
    expect(byId('pendingReviewSaid').textContent).toBe('pressed bookedOnly');
  });

  it('useNarrow follows the media query', async () => {
    function Probe() {
      return d('p', { 'data-testid': 'probe' }, useNarrow() ? 'narrow' : 'wide');
    }
    await mount(d(Probe));
    expect(byId('probe').textContent).toBe('narrow');
    await act(async () => media.set(false));
    expect(byId('probe').textContent).toBe('wide');
    await act(async () => media.set(true));
    expect(byId('probe').textContent).toBe('narrow');
  });
});
