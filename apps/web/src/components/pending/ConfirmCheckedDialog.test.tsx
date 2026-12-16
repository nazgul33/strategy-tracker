// The confirm step of "Confirm checked" (spec D23, D29): what each group books, deletes, replaces, applies, settles and clears, the warnings, the
// keep boxes, and its two buttons.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { pendingReviewKit } from '../../testing/pendingReviewKit';
import { IB_ASSUMED_DAY, IB_NOTHING_DAY, MR_CORRECTION_DAY, OWNER_EXAMPLE, groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';
import type { TickId } from './pendingTicks';
import type { ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const kit = await pendingReviewKit();
const { d, act, mount, byId, query, click } = kit;
const { ConfirmCheckedDialog } = await import('./ConfirmCheckedDialog');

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
const gid = (g: ViewGroupWire) => `${g.runId}-${g.key}`;
const ids = (g: ViewGroupWire, ...keys: string[]): TickId[] => keys.map((key) => `${g.key}#${key}`);
/** A list of the step: its head and its items. */
const list = (name: string, g: ViewGroupWire): [string, ...string[]] => {
  const el = byId(`confirmChecked${name}-${gid(g)}`);
  return [el.querySelector('p')!.textContent, ...[...el.querySelectorAll('li')].map((li) => li.textContent)];
};
const calls = { confirm: 0, back: 0, keep: [] as [TickId, boolean][] };
const show = (groups: ViewGroupWire[], on: TickId[], over: { keeps?: TickId[]; busy?: boolean } = {}) => {
  Object.assign(calls, { confirm: 0, back: 0, keep: [] });
  return mount(
    d(ConfirmCheckedDialog, {
      groups,
      on: new Set(on),
      keeps: new Set(over.keeps ?? []),
      onKeep: (id, keep) => calls.keep.push([id, keep]),
      onConfirm: () => { calls.confirm += 1; },
      onBack: () => { calls.back += 1; },
      busy: over.busy ?? false,
    }),
  );
};
const escape = () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });

describe('ConfirmCheckedDialog', () => {
  afterEach(() => kit.unmount());

  it('lists per group what it books, deletes, replaces, applies, settles and clears', async () => {
    const idle = groupWire('2026-12-07:buy', 5, { lines: [lineWire('new', sideWire('L70', { price: myr('5.00') }), null)] });
    const on = [...ids(G, 'L3', 'L2', 'R4', 'R2'), ...ids(M, 'C7', 'R10', 'L12', 'R11'), ...ids(IB_ASSUMED_DAY, 'A0'), ...ids(IB_NOTHING_DAY, 'N')];
    await show([idle, G, M, IB_NOTHING_DAY, IB_ASSUMED_DAY], on);
    expect(byId('confirmCheckedStep').closest('[role="dialog"]')!.getAttribute('aria-label')).toBe('Confirm checked');
    expect(byId(`confirmCheckedGroup-${gid(G)}`).querySelector('h4')!.textContent).toBe('Buy Tue 2026-12-08');
    expect(list('Books', G)).toEqual(['Books (1)', 'Buy 3 @ $30.10']);
    expect(list('Deletes', G)).toEqual(['Deletes (1)', 'Buy 5 @ $31.05']);
    expect(list('Replaces', G)).toEqual(['Replaces (1)', 'Buy 5 @ $30.45 → Buy 5 @ $30.50']);
    expect(byId(`confirmCheckedClears-${gid(G)}`).textContent).toBe('1 already booked: they leave the list');
    expect(query(`confirmCheckedApplies-${gid(G)}`)).toBeNull();
    // MR: a correction with both boxes applies its change; another line with both is a replace.
    expect(list('Applies', M)).toEqual(['Applies the change (1)', 'Buy 5 @ $20.00 → Buy 6 @ $20.00']);
    expect(list('Replaces', M)).toEqual(['Replaces (1)', 'Buy 5 @ $19.50 → Buy 7 @ $19.50']);
    expect(query(`confirmCheckedBooks-${gid(M)}`)).toBeNull();
    // IB: the ticked orders settle as filled and the day's other orders as not filled; "Nothing filled" settles every order as not filled.
    expect(list('Settles', IB_ASSUMED_DAY)).toEqual(['Settles as filled (1)', 'Buy 4 MOC']);
    expect(list('NotFilled', IB_ASSUMED_DAY)).toEqual(['Settled as not filled (2)', 'Buy 3 LOC $44.00', 'Sell 4 LMT $47.00']);
    expect(byId(`confirmCheckedNothing-${gid(IB_NOTHING_DAY)}`).textContent).toBe('Nothing filled: settles the day with nothing filled');
    expect(list('NotFilled', IB_NOTHING_DAY)).toEqual(['Settled as not filled (2)', 'Buy 4 LOC $43.00', 'Sell 4 LMT $48.00']);
    // A group the press leaves alone is not listed.
    expect(query(`confirmCheckedGroup-${gid(idle)}`)).toBeNull();
    await click(byId('confirmCheckedGo'));
    expect(calls).toMatchObject({ confirm: 1, back: 0 });
  });

  it('lists the books-it-twice lines in amber', async () => {
    await show([G], ids(G, 'L2', 'L1'));
    // An update booked without its fill deleted books the order twice; a differs line booked alone only keeps both.
    const warning = byId(`confirmCheckedTwice-${gid(G)}`);
    expect(warning.textContent).toBe('⚠ Books the same order twice: Buy 5 @ $30.50');
    expect(warning.className).toContain('text-warning');
    expect(list('Books', G)).toEqual(['Books (2)', 'Buy 18 @ $31.30', 'Buy 5 @ $30.50']);
  });

  it('offers Keep the screenshot for review only for ticked edited rows with a stored, unkept image', async () => {
    const row = (key: string, over: Parameters<typeof sideWire>[1]) => lineWire('new', sideWire(key, { price: myr('5.00'), edited: true, hasImage: true, ...over }), null);
    const g = groupWire('2026-12-09:buy', 9, {
      lines: [
        row('L1', { shares: 1 }),
        row('L2', { shares: 2 }),
        row('L3', { shares: 3, imageKept: true }),
        row('L4', { shares: 4, hasImage: false }),
        row('L5', { shares: 5, edited: false }),
        lineWire('update', sideWire('C6', { price: myr('5.00'), shares: 6, edited: true, hasImage: true }), sideWire('R6', { price: myr('5.00'), shares: 5 })),
      ],
    });
    // L2 is not ticked.
    await show([g], ids(g, 'L1', 'L3', 'L4', 'L5', 'C6', 'R6'), { keeps: [] });
    const boxes = [...document.querySelectorAll<HTMLInputElement>('[data-testid^="confirmCheckedKeep-"]')];
    expect(boxes.map((b) => b.getAttribute('data-testid'))).toEqual([`confirmCheckedKeep-${g.key}#L1`]);
    expect(boxes[0]!.checked).toBe(false);
    expect(boxes[0]!.closest('label')!.textContent).toBe('Keep the screenshot for review: Buy 1 @ $5.00');
    await click(boxes[0]!);
    expect(calls.keep).toEqual([[`${g.key}#L1`, true]]);
    kit.unmount();
    await show([g], ids(g, 'L1'), { keeps: ids(g, 'L1') });
    expect((byId(`confirmCheckedKeep-${g.key}#L1`) as HTMLInputElement).checked).toBe(true);
  });

  it('Escape is Back', async () => {
    await show([G], ids(G, 'L3'));
    await escape();
    expect(calls).toMatchObject({ confirm: 0, back: 1 });
    await click(byId('confirmCheckedBack'));
    expect(calls.back).toBe(2);
  });

  it('busy disables Confirm while the request runs', async () => {
    await show([G], ids(G, 'L3'), { busy: true });
    expect((byId('confirmCheckedGo') as HTMLButtonElement).disabled).toBe(true);
    expect((byId('confirmCheckedBack') as HTMLButtonElement).disabled).toBe(true);
    // Nothing closes the step while the request is out.
    await escape();
    expect(calls).toMatchObject({ confirm: 0, back: 0 });
  });
});
