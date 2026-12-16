// Pending-view answers as the server builds them (spec D4, D8, D11, D15), for the tick, outcome and component tests. Prices are myriadths as strings.
import type { AssumedHeadWire, HandOnlyWire, ViewGroupWire, ViewLineWire, ViewSideWire, ViewTagWire } from '../components/pending/pendingViewTypes';

/** `'30.50'` -> `'305000'`: dollars as myriadths, no floats. */
export const myr = (usd: string): string => {
  const [whole = '0', frac = ''] = usd.split('.');
  return String(BigInt(whole + frac.padEnd(4, '0').slice(0, 4)));
};

export function sideWire(key: string, over: Partial<ViewSideWire> = {}): ViewSideWire {
  return {
    key, side: 'buy', filledOn: '2026-12-08', orderPrice: null, orderType: null, shares: 1, orderedShares: null, price: null, fee: null,
    shot: null, badge: null, source: null, bucket: null, captureId: null, hasImage: false, imageKept: false, edited: false, tags: [],
    handOnly: null, disabled: null, notAlone: null, ...over,
  };
}

export function lineWire(kind: ViewLineWire['kind'], left: ViewSideWire | null, right: ViewSideWire | null, note: ViewLineWire['note'] = null): ViewLineWire {
  return { kind, left, right, note };
}

export function groupWire(key: string, runId: number, over: Partial<ViewGroupWire> & { lines: ViewLineWire[] }): ViewGroupWire {
  return {
    key, runId, day: key.slice(0, 10), side: key.length > 10 ? (key.slice(11) as 'buy' | 'sell') : null, version: '0123456789abcdef', shots: [], why: [],
    beforeCycle: false, assumed: null, replaced: [], unmatched: [], ...over,
  };
}

export const withVersion = (g: ViewGroupWire, version: string): ViewGroupWire => ({ ...g, version });

const shotLeft = (key: string, shot: number, price: string, shares: number, over: Partial<ViewSideWire> = {}): ViewSideWire =>
  sideWire(key, { shot, orderPrice: myr(price), orderedShares: shares, shares, price: myr(price), captureId: 10 + shot, hasImage: true, ...over });
const booked = (key: string, price: string, shares: number, over: Partial<ViewSideWire> = {}): ViewSideWire =>
  sideWire(key, { price: myr(price), shares, source: 'screenshot', ...over });

/**
 * The owner's example (D11), a VR buy day: one `differs`, two `booked-only`, one `update`, one `new` that would cross, one `same`, one marked `new`.
 * The `differs` and `booked-only` fills are typed fills with a typed order price and no order identity: a fill a screenshot booked is hand only
 * on a `booked-only` line (decision 16), and two different known orders never pair (decision 15).
 */
export const OWNER_EXAMPLE: ViewGroupWire = groupWire('2026-12-08:buy', 5, {
  version: 'a1b2c3d4e5f60718',
  shots: [{ ordinal: 1, captureId: 11, rows: 3 }, { ordinal: 2, captureId: 12, rows: 2 }],
  lines: [
    lineWire('differs', shotLeft('L1', 1, '31.30', 18), booked('R1', '31.32', 15, { source: 'typed', orderPrice: myr('31.32') }), { apart: '200' }),
    lineWire('booked-only', null, booked('R2', '31.05', 5, { source: 'typed' })),
    lineWire('booked-only', null, booked('R3', '30.90', 4, { source: 'typed', orderPrice: myr('30.90') })),
    lineWire('update', shotLeft('L2', 1, '30.50', 5), booked('R4', '30.45', 5, { orderPrice: myr('30.50') }), { fill: '500' }),
    lineWire('new', shotLeft('L3', 2, '30.10', 3), null),
    lineWire('same', shotLeft('L4', 1, '29.90', 1, { disabled: 'same' }), booked('R5', '29.90', 1, { orderPrice: myr('29.90'), disabled: 'same' })),
    lineWire('new', shotLeft('L5', 2, '29.75', 2, { handOnly: 'marked', tags: [{ t: 'mark', price: myr('29.75'), kind: 'other-day', on: '2026-12-04', shares: 2 }] }), null),
  ],
  why: [{ left: 'L3', nearest: 'R3', crosses: { left: 'L2', right: 'R4' } }],
});

const assumedTag = (outcome: 'filled' | 'not-filled' | 'uncertain', type: 'loc' | 'moc' | 'limit', kind: string, closeSays: 'at-close' | 'close-le-limit' | 'high-lt-limit' | null): ViewTagWire =>
  ({ t: 'assumed', outcome, type, kind, closeSays });

function assumedOrder(index: number, over: Partial<ViewSideWire>, tag: ViewTagWire, handOnly: HandOnlyWire | null): ViewLineWire {
  return lineWire('new', sideWire(`A${index}`, { badge: 'assumed', source: 'assumed', filledOn: '2026-12-14', tags: [tag], handOnly, ...over }), null);
}

const head = (over: Partial<AssumedHeadWire> = {}): AssumedHeadWire => ({
  close: myr('44.39'), high: myr('45.00'), flag: null, notCountedYet: false, nothing: { handOnly: null, byNew: false }, ...over,
});

/** An unflagged assumed day of three orders: a MOC buy and a LOC buy the close says filled, a limit sell it says did not fill. */
export const IB_ASSUMED_DAY: ViewGroupWire = groupWire('2026-12-14', 7, {
  version: 'b2c3d4e5f6071829',
  assumed: head(),
  lines: [
    assumedOrder(0, { shares: 4, price: myr('44.39'), orderType: 'moc' }, assumedTag('filled', 'moc', 'normal', 'at-close'), null),
    assumedOrder(1, { shares: 3, price: myr('44.00'), orderPrice: myr('44.00'), orderType: 'loc' }, assumedTag('filled', 'loc', 'normal', 'close-le-limit'), null),
    assumedOrder(2, { side: 'sell', shares: 4, price: myr('47.00'), orderPrice: myr('47.00'), orderType: 'limit' }, assumedTag('not-filled', 'limit', 'take-profit', 'high-lt-limit'), 'not-judged'),
  ],
});

/** An unflagged assumed day whose close says no order filled: "New" ticks "Nothing filled". */
export const IB_NOTHING_DAY: ViewGroupWire = groupWire('2026-12-11', 7, {
  version: 'c3d4e5f607182930',
  assumed: head({ nothing: { handOnly: null, byNew: true } }),
  lines: [
    assumedOrder(0, { filledOn: '2026-12-11', shares: 4, price: myr('43.00'), orderPrice: myr('43.00'), orderType: 'loc' }, assumedTag('not-filled', 'loc', 'normal', 'close-le-limit'), 'not-judged'),
    assumedOrder(1, { filledOn: '2026-12-11', side: 'sell', shares: 4, price: myr('48.00'), orderPrice: myr('48.00'), orderType: 'limit' }, assumedTag('not-filled', 'limit', 'take-profit', 'high-lt-limit'), 'not-judged'),
  ],
});

/** A flagged day (no close): every order and "Nothing filled" are hand only. */
export const IB_FLAGGED_DAY: ViewGroupWire = groupWire('2026-12-10', 7, {
  version: 'd4e5f60718293041',
  assumed: head({ close: null, high: null, flag: 'no-close', nothing: { handOnly: 'not-judged', byNew: false } }),
  lines: [
    assumedOrder(0, { filledOn: '2026-12-10', shares: 4, price: myr('44.00'), orderPrice: myr('44.00'), orderType: 'loc' }, assumedTag('uncertain', 'loc', 'normal', null), 'not-judged'),
    assumedOrder(1, { filledOn: '2026-12-10', side: 'sell', shares: 4, price: myr('48.00'), orderPrice: myr('48.00'), orderType: 'limit' }, assumedTag('uncertain', 'limit', 'take-profit', null), 'not-judged'),
  ],
});

/** An MR buy day: a correction (an `update`), an update whose right is `notAlone` (`not-last`), and a greyed `booked-only` (`not-last`). */
export const MR_CORRECTION_DAY: ViewGroupWire = groupWire('2026-12-10:buy', 9, {
  version: 'e5f6071829304152',
  lines: [
    lineWire('update', sideWire('C7', { filledOn: '2026-12-10', shares: 6, price: myr('20.00'), orderPrice: myr('20.00') }), sideWire('R10', { filledOn: '2026-12-10', shares: 5, price: myr('20.00'), source: 'screenshot', bucket: 2 }), { shares: [5, 6] }),
    lineWire(
      'update',
      sideWire('L12', { filledOn: '2026-12-10', shares: 7, price: myr('19.50'), orderPrice: myr('19.50'), shot: 1, captureId: 21 }),
      sideWire('R11', { filledOn: '2026-12-10', shares: 5, price: myr('19.50'), source: 'screenshot', bucket: 3, notAlone: 'not-last' }),
      { shares: [5, 7] },
    ),
    lineWire('booked-only', null, sideWire('R13', { filledOn: '2026-12-10', shares: 3, price: myr('19.00'), source: 'typed', bucket: 1, disabled: 'not-last' })),
  ],
});
