import { describe, expect, test } from 'bun:test';
import { footerTotals, groupSummary, lineOutcome, nothingOutcome, stepIsEmpty, stepLists, type OutcomeKey } from './pendingOutcome';
import { tickId, type TickId } from './pendingTicks';
import type { ViewGroupWire, ViewLineWire } from './pendingViewTypes';
import { groupWire, IB_ASSUMED_DAY, IB_NOTHING_DAY, lineWire, MR_CORRECTION_DAY, myr, OWNER_EXAMPLE, sideWire } from '../../testing/pendingView';

const left = (key = 'L1', over = {}) => sideWire(key, { price: myr('10.00'), ...over });
const right = (key = 'R1', over = {}) => sideWire(key, { price: myr('10.00'), ...over });
const ids = (g: ViewGroupWire, ...keys: string[]): Set<TickId> => new Set(keys.map((k) => tickId(g, k)));

type Strategy = 'mr' | 'vr' | 'ib';
interface Row { name: string; line: ViewLineWire; strategy?: Strategy; cells: [boolean, boolean, OutcomeKey, boolean?][] }

const ROWS: Row[] = [
  { name: 'same', line: lineWire('same', left('L1', { disabled: 'same' }), right('R1', { disabled: 'same' })), cells: [[false, false, 'alreadyBooked']] },
  { name: 'new', line: lineWire('new', left(), null), cells: [[true, false, 'book'], [false, false, 'staysWaiting']] },
  { name: 'new, hand only', line: lineWire('new', left('L1', { handOnly: 'undated' }), null), cells: [[true, false, 'book'], [false, false, 'handOnly']] },
  { name: 'new, greyed', line: lineWire('new', left('L1', { disabled: 'after-today' }), null), cells: [[false, false, 'staysWaiting']] },
  { name: 'new, marked', line: lineWire('new', left('L1', { handOnly: 'marked', tags: [{ t: 'mark', price: myr('10.00'), kind: 'other-day', on: null, shares: null }] }), null), cells: [[true, false, 'maybeDuplicate', true], [false, false, 'handOnly']] },
  { name: 'booked only', line: lineWire('booked-only', null, right()), cells: [[false, true, 'delete'], [false, false, 'keep']] },
  { name: 'booked only, greyed', line: lineWire('booked-only', null, right('R1', { disabled: 'not-last' })), cells: [[false, false, 'staysBooked']] },
  {
    name: 'update', line: lineWire('update', left(), right()),
    cells: [[true, true, 'replace'], [true, false, 'twice', true], [false, true, 'deleteOnly'], [false, false, 'keepBooked']],
  },
  {
    name: 'update, MR', line: lineWire('update', left(), right()), strategy: 'mr',
    cells: [[true, true, 'replaceInPlace'], [true, false, 'twice', true], [false, true, 'deleteOnly'], [false, false, 'keepBooked']],
  },
  {
    name: 'update, MR correction', line: lineWire('update', left('C7'), right()), strategy: 'mr',
    cells: [[true, true, 'applyChange'], [true, false, 'twice', true], [false, true, 'deleteOnly'], [false, false, 'keepBooked']],
  },
  {
    name: 'differs', line: lineWire('differs', left(), right('R1', { price: myr('10.02') })),
    cells: [[true, true, 'replace'], [true, false, 'bookKeepBoth'], [false, true, 'deleteOnly'], [false, false, 'keepBooked']],
  },
  {
    name: 'differs, MR', line: lineWire('differs', left(), right('R1', { price: myr('10.02') })), strategy: 'mr',
    cells: [[true, true, 'replaceInPlace'], [true, false, 'bookKeepBoth'], [false, true, 'deleteOnly'], [false, false, 'keepBooked']],
  },
];

describe('lineOutcome', () => {
  test('every cell of the outcome table', () => {
    for (const row of ROWS) {
      for (const [l, r, key, amber] of row.cells) {
        const got = lineOutcome(row.line, l, r, { strategy: row.strategy ?? 'vr', dayHasTick: false });
        expect({ row: row.name, l, r, ...got }).toEqual({ row: row.name, l, r, key, amber: amber === true });
      }
    }
  });

  test('an IB assumed new line: book as filled when ticked; did not fill when the day has a tick; stays assumed when it has none', () => {
    const line = IB_ASSUMED_DAY.lines[0]!;
    expect(lineOutcome(line, true, false, { strategy: 'ib', dayHasTick: true })).toEqual({ key: 'bookAsFilled', amber: false });
    expect(lineOutcome(line, false, false, { strategy: 'ib', dayHasTick: true })).toEqual({ key: 'notFilled', amber: false });
    expect(lineOutcome(line, false, false, { strategy: 'ib', dayHasTick: false })).toEqual({ key: 'staysAssumed', amber: false });
    const notFilled = IB_ASSUMED_DAY.lines[2]!;
    expect(lineOutcome(notFilled, false, false, { strategy: 'ib', dayHasTick: false }).key).toBe('staysAssumed');
  });

  test('a marked new line ticked says may be a duplicate in amber', () => {
    const marked = OWNER_EXAMPLE.lines[6]!;
    expect(lineOutcome(marked, true, false, { strategy: 'vr', dayHasTick: false })).toEqual({ key: 'maybeDuplicate', amber: true });
  });
});

describe('nothingOutcome', () => {
  test('settles the day with nothing filled when ticked, stays assumed with no tick', () => {
    expect(nothingOutcome(true, false)).toBe('nothingFilled');
    expect(nothingOutcome(false, false)).toBe('staysAssumed');
    expect(nothingOutcome(false, true)).toBeNull();
  });
});

describe('groupSummary', () => {
  test('+3 fills, −1 fill, net +12 sh, +$365.40, 9 booked after', () => {
    const idle = [2, 3, 4, 5, 6, 7].map((n) => lineWire('booked-only', null, right(`R${n}`, { shares: 1 })));
    const g = groupWire('2026-12-08:buy', 5, {
      lines: [
        lineWire('new', left('L1', { shares: 4, price: myr('30.00') }), null),
        lineWire('new', left('L2', { shares: 5, price: myr('30.00') }), null),
        lineWire('update', left('L3', { shares: 6, price: myr('29.00') }), right('R1', { shares: 3, price: myr('26.20') })),
        ...idle,
      ],
    });
    const s = groupSummary(g, ids(g, 'L1', 'L2', 'L3', 'R1'));
    expect({ books: s.books, deletes: s.deletes, netShares: s.netShares, amount: s.amount, after: s.after, ib: s.ib })
      .toEqual({ books: 3, deletes: 1, netShares: 12, amount: 3_654_000n, after: 9, ib: null });
  });

  test('no ticks: no change', () => {
    const s = groupSummary(OWNER_EXAMPLE, new Set());
    expect(s).toMatchObject({ books: 0, deletes: 0, netShares: 0, amount: 0n, after: 5 });
  });

  test('an IB day summary counts bought, sold and assumed orders settled as not filled', () => {
    const G = IB_ASSUMED_DAY;
    expect(groupSummary(G, ids(G, 'A0', 'A1')).ib).toEqual({ bought: 7, sold: 0, notFilled: 1, nothing: false, staysAssumed: false });
    expect(groupSummary(G, ids(G, 'A0', 'A1', 'A2')).ib).toEqual({ bought: 7, sold: 4, notFilled: 0, nothing: false, staysAssumed: false });
    expect(groupSummary(G, ids(G, 'N')).ib).toEqual({ bought: 0, sold: 0, notFilled: 0, nothing: true, staysAssumed: false });
    expect(groupSummary(G, new Set()).ib).toEqual({ bought: 0, sold: 0, notFilled: 0, nothing: false, staysAssumed: true });
    expect(groupSummary(G, ids(G, 'A0')).amount).toBe(4n * BigInt(myr('44.39')));
  });

  test('an IB day with screenshot rows has no assumed stay', () => {
    const day = groupWire('2026-12-09', 7, {
      lines: [
        lineWire('new', left('L1', { shares: 2 }), null),
        lineWire('new', left('L2', { shares: 3, side: 'sell' }), null),
        lineWire('booked-only', null, right('R1', { shares: 1 })),
      ],
    });
    expect(groupSummary(day, ids(day, 'L1', 'L2', 'R1')).ib).toEqual({ bought: 2, sold: 3, notFilled: 0, nothing: false, staysAssumed: false });
  });
});

describe('footerTotals', () => {
  test('counts book, delete, ticked boxes, cleared same rows, unticked rows staying and lines booking twice', () => {
    const G = OWNER_EXAMPLE;
    const opened = ids(G, 'L3', 'L2', 'R4', 'R2');
    expect(footerTotals([G], opened)).toEqual({ book: 2, delete: 2, ticked: 4, cleared: 1, staysWaiting: 2, twice: 0 });
    expect(footerTotals([G], ids(G, 'L2'))).toEqual({ book: 1, delete: 0, ticked: 1, cleared: 1, staysWaiting: 3, twice: 1 });
    expect(footerTotals([G], new Set())).toEqual({ book: 0, delete: 0, ticked: 0, cleared: 1, staysWaiting: 4, twice: 0 });
  });

  test('a same line whose left is greyed for another reason is not cleared: it stays waiting', () => {
    const g = groupWire('2026-12-09:buy', 9, {
      lines: [
        lineWire('same', left('L1', { disabled: 'same' }), right('R1', { disabled: 'same' })),
        lineWire('same', left('L2', { disabled: 'cycle-closed' }), right('R2', { disabled: 'cycle-closed' })),
      ],
    });
    expect(footerTotals([g], new Set())).toEqual({ book: 0, delete: 0, ticked: 0, cleared: 1, staysWaiting: 1, twice: 0 });
    expect(stepLists(g, new Set()).clears).toBe(1);
  });

  test('adds the groups of every run and counts Nothing filled as a ticked box, not as a book', () => {
    const totals = footerTotals([OWNER_EXAMPLE, MR_CORRECTION_DAY, IB_ASSUMED_DAY], new Set([...ids(OWNER_EXAMPLE, 'L3'), ...ids(MR_CORRECTION_DAY, 'C7', 'R10'), ...ids(IB_ASSUMED_DAY, 'N')]));
    expect(totals).toMatchObject({ book: 2, delete: 1, ticked: 4, twice: 0 });
    expect(totals.staysWaiting).toBe(3 + 1);
  });
});

describe('stepLists', () => {
  const keys = (sides: ({ key: string } | null)[]): string[] => sides.map((s) => s!.key);

  test('sorts the ticked lines into books, deletes, replaces and applies, and counts the same rows that are cleared', () => {
    const G = OWNER_EXAMPLE;
    const s = stepLists(G, ids(G, 'L3', 'L2', 'R4', 'R2', 'L1'));
    expect(keys(s.books.map((l) => l.left))).toEqual(['L1', 'L3']);
    expect(keys(s.deletes.map((l) => l.right))).toEqual(['R2']);
    expect(keys(s.replaces.map((l) => l.left))).toEqual(['L2']);
    expect(s).toMatchObject({ applies: [], settles: [], notFilled: [], nothing: false, clears: 1, twice: [] });
    // An update booked without its delete books twice; a differs line booked alone does not.
    expect(keys(stepLists(G, ids(G, 'L2', 'L1')).twice.map((l) => l.left))).toEqual(['L2']);
    const M = MR_CORRECTION_DAY;
    const mr = stepLists(M, ids(M, 'C7', 'R10', 'L12', 'R11'));
    expect(keys(mr.applies.map((l) => l.left))).toEqual(['C7']);
    expect(keys(mr.replaces.map((l) => l.left))).toEqual(['L12']);
  });

  test('an assumed day settles its ticked orders as filled and the others as not filled, or all of them with Nothing filled; with no tick it is left out', () => {
    const D = IB_ASSUMED_DAY;
    const some = stepLists(D, ids(D, 'A0'));
    expect(keys(some.settles)).toEqual(['A0']);
    expect(keys(some.notFilled)).toEqual(['A1', 'A2']);
    expect(some.books).toEqual([]);
    const none = stepLists(IB_NOTHING_DAY, ids(IB_NOTHING_DAY, 'N'));
    expect(none.nothing).toBe(true);
    expect(keys(none.notFilled)).toEqual(['A0', 'A1']);
    expect(stepIsEmpty(none)).toBe(false);
    const idle = stepLists(D, new Set());
    expect(idle.notFilled).toEqual([]);
    expect(stepIsEmpty(idle)).toBe(true);
    // A group with only a same row still does something: the row is cleared.
    expect(stepIsEmpty(stepLists(OWNER_EXAMPLE, new Set()))).toBe(false);
  });

  test('a keep is offered for a ticked row that was edited and whose screenshot is stored and not kept', () => {
    const row = (key: string, over = {}) => lineWire('new', left(key, { edited: true, hasImage: true, ...over }), null);
    const g = groupWire('2026-12-09:buy', 9, {
      lines: [row('L1'), row('L2'), row('L3', { imageKept: true }), row('L4', { hasImage: false }), row('L5', { edited: false }), lineWire('update', left('C6', { edited: true, hasImage: true }), right('R6'))],
    });
    expect(keys(stepLists(g, ids(g, 'L1', 'L3', 'L4', 'L5', 'C6', 'R6')).keepable)).toEqual(['L1']);
  });
});
