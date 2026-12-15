import { describe, expect, test } from 'bun:test';
import {
  carryOver, categoryBoxes, clearTicks, counts, matchScreenshots, openingTicks, pressBodies, pressToggle, setBox, tickId, toggleState,
  type BucketPick, type TickId,
} from './pendingTicks';
import type { ViewGroupWire } from './pendingViewTypes';
import { groupWire, IB_ASSUMED_DAY, IB_FLAGGED_DAY, IB_NOTHING_DAY, lineWire, MR_CORRECTION_DAY, myr, OWNER_EXAMPLE, sideWire, withVersion } from '../../testing/pendingView';

const O = OWNER_EXAMPLE;
const M = MR_CORRECTION_DAY;
const id = (g: ViewGroupWire, key: string): TickId => tickId(g, key);
const ids = (g: ViewGroupWire, ...keys: string[]): Set<TickId> => new Set(keys.map((k) => id(g, k)));
const sorted = (s: Iterable<TickId>): TickId[] => [...s].sort();

describe('opening ticks', () => {
  test('opens with New and Updates on', () => {
    expect(sorted(openingTicks([O]))).toEqual(sorted(ids(O, 'L3', 'L2', 'R4')));
  });

  test('a flagged or hand-only left box is not opened on, and an assumed day opens on the orders the close says filled', () => {
    expect(openingTicks([O]).has(id(O, 'L5'))).toBe(false);
    expect(sorted(openingTicks([IB_ASSUMED_DAY]))).toEqual(sorted(ids(IB_ASSUMED_DAY, 'A0', 'A1')));
  });
});

describe('toggles', () => {
  test('each toggle is on, off and mixed with its count; disabled at 0', () => {
    expect(counts([O])).toEqual({ new: 1, updates: 1, differs: 1, bookedOnly: 2 });
    const opened = openingTicks([O]);
    expect(toggleState([O], opened, 'new')).toBe('on');
    expect(toggleState([O], opened, 'updates')).toBe('on');
    expect(toggleState([O], opened, 'differs')).toBe('off');
    expect(toggleState([O], opened, 'bookedOnly')).toBe('off');
    expect(toggleState([O], ids(O, 'R2'), 'bookedOnly')).toBe('mixed');
    expect(toggleState([O], ids(O, 'R2', 'R3'), 'bookedOnly')).toBe('on');
    expect(toggleState([O], ids(O, 'L2'), 'updates')).toBe('mixed');
    expect(counts([M]).new).toBe(0);
    expect(toggleState([M], new Set(), 'new')).toBe('off');
  });

  test('pressing a toggle: off and mixed tick the category, on unticks it', () => {
    const off = pressToggle([O], new Set(), 'bookedOnly');
    expect(sorted(off)).toEqual(sorted(ids(O, 'R2', 'R3')));
    expect(sorted(pressToggle([O], ids(O, 'R2'), 'bookedOnly'))).toEqual(sorted(ids(O, 'R2', 'R3')));
    expect(pressToggle([O], off, 'bookedOnly').size).toBe(0);
  });

  test('Updates and Differs tick both sides', () => {
    expect(sorted(pressToggle([O], new Set(), 'updates'))).toEqual(sorted(ids(O, 'L2', 'R4')));
    expect(sorted(pressToggle([O], new Set(), 'differs'))).toEqual(sorted(ids(O, 'L1', 'R1')));
  });

  test('a button leaves the other categories alone', () => {
    const next = pressToggle([O], openingTicks([O]), 'updates');
    expect(sorted(next)).toEqual(sorted(ids(O, 'L3')));
  });
});

describe('Match screenshots and Clear', () => {
  test('Match screenshots turns all four on and leaves hand-only boxes as they were', () => {
    const all = sorted(ids(O, 'L1', 'R1', 'R2', 'R3', 'L2', 'R4', 'L3'));
    expect(sorted(matchScreenshots([O], new Set()))).toEqual(all);
    const handTicked = matchScreenshots([O], ids(O, 'L5'));
    expect(sorted(handTicked)).toEqual(sorted([...all, id(O, 'L5')]));
    expect(matchScreenshots([O], new Set()).has(id(O, 'L5'))).toBe(false);
  });

  test('Match screenshots does not tick Nothing filled where a hand-ticked order stands, so the order stays ticked', () => {
    const G = withVersion(IB_NOTHING_DAY, IB_NOTHING_DAY.version);
    const order = id(G, 'A0');
    const kept = matchScreenshots([G], new Set([order]));
    expect(sorted(kept)).toEqual([order]);
    expect(sorted(matchScreenshots([G], new Set()))).toEqual([id(G, 'N')]);
    const alsoOther = matchScreenshots([G, O], new Set([order]));
    expect(alsoOther.has(order)).toBe(true);
    expect(alsoOther.has(id(G, 'N'))).toBe(false);
    expect(alsoOther.has(id(O, 'L3'))).toBe(true);
  });

  test('the New toggle does not tick Nothing filled where a hand-ticked order stands, and reads on', () => {
    const G = IB_NOTHING_DAY;
    const order = id(G, 'A0');
    const hand = new Set([order]);
    expect(toggleState([G], hand, 'new')).toBe('off');
    expect(sorted(pressToggle([G], hand, 'new'))).toEqual([order]);
    expect(sorted(pressToggle([G], new Set(), 'new'))).toEqual([id(G, 'N')]);
    expect(toggleState([G, O], new Set([order, ...openingTicks([O])]), 'new')).toBe('on');
  });

  test('Clear unticks every box, hand ticks included', () => {
    const on = matchScreenshots([O, IB_ASSUMED_DAY], ids(O, 'L5'));
    expect(on.size).toBeGreaterThan(5);
    expect(clearTicks([O, IB_ASSUMED_DAY], on).size).toBe(0);
    const scoped = clearTicks([O, IB_ASSUMED_DAY], on, { groupKey: O.key });
    expect([...scoped].every((t) => t.startsWith(IB_ASSUMED_DAY.key))).toBe(true);
    expect(scoped.size).toBeGreaterThan(0);
  });

  test('greyed and hand-only boxes are never ticked by a button nor counted', () => {
    const undated = groupWire('2026-12-09:buy', 5, {
      lines: [
        lineWire('new', sideWire('L40', { price: myr('10.00'), handOnly: 'undated' }), null),
        lineWire('new', sideWire('L41', { price: myr('9.00'), handOnly: 'crossed' }), null),
        lineWire('new', sideWire('L42', { price: myr('8.00'), disabled: 'after-today' }), null),
        lineWire('booked-only', null, sideWire('R40', { price: myr('7.00'), disabled: 'run-closed' })),
      ],
    });
    const groups = [O, undated, IB_ASSUMED_DAY, M];
    const never = [
      id(O, 'L4'), id(O, 'R5'), id(O, 'L5'), id(undated, 'L40'), id(undated, 'L41'), id(undated, 'L42'), id(undated, 'R40'),
      id(IB_ASSUMED_DAY, 'A2'), id(M, 'R13'),
    ];
    const all = new Set(matchScreenshots(groups, new Set()));
    for (const t of never) expect(all.has(t)).toBe(false);
    for (const cat of ['new', 'updates', 'differs', 'bookedOnly'] as const) {
      for (const t of never) expect(categoryBoxes(groups, cat)).not.toContain(t);
    }
    expect(counts([undated])).toEqual({ new: 0, updates: 0, differs: 0, bookedOnly: 0 });
    expect(setBox(groups, new Set(), id(O, 'R5'), true).size).toBe(0);
    expect(setBox(groups, new Set(), id(M, 'R13'), true).size).toBe(0);
  });

  test('a booked fill of an assumed day (assumed-day-fill) is ticked by hand only, never by Booked only or Match screenshots', () => {
    const day = groupWire('2026-12-09', 5, {
      lines: [lineWire('booked-only', null, sideWire('R60', { price: myr('36.20'), side: 'sell', handOnly: 'assumed-day-fill' }))],
    });
    expect(categoryBoxes([day], 'bookedOnly')).toEqual([]);
    expect(counts([day]).bookedOnly).toBe(0);
    expect(matchScreenshots([day], new Set()).size).toBe(0);
    expect([...setBox([day], new Set(), id(day, 'R60'), true)]).toEqual([id(day, 'R60')]);
  });

  test('a booked fill a screenshot made (from-screenshot) is ticked by hand only, never by Booked only or Match screenshots; a typed one is', () => {
    const day = groupWire('2026-12-09:buy', 5, {
      lines: [
        lineWire('booked-only', null, sideWire('R70', { price: myr('36.20'), source: 'screenshot', handOnly: 'from-screenshot' })),
        lineWire('booked-only', null, sideWire('R71', { price: myr('36.10'), source: 'typed' })),
      ],
    });
    expect(categoryBoxes([day], 'bookedOnly')).toEqual([id(day, 'R71')]);
    expect(counts([day]).bookedOnly).toBe(1);
    expect(pressToggle([day], new Set(), 'bookedOnly').has(id(day, 'R70'))).toBe(false);
    expect([...matchScreenshots([day], new Set())]).toEqual([id(day, 'R71')]);
    expect(setBox([day], new Set(), id(day, 'R70'), true).has(id(day, 'R70'))).toBe(true);
    const ticked = setBox([day], matchScreenshots([day], new Set()), id(day, 'R70'), true);
    expect(sorted(ticked)).toEqual(sorted(ids(day, 'R70', 'R71')));
    expect(toggleState([day], ticked, 'bookedOnly')).toBe('on');
    expect(pressBodies([day], ticked, new Map(), new Set())[0]!.body.groups[0]!.delete).toEqual(['R70', 'R71']);
    expect(clearTicks([day], ticked, { runId: 5 }).size).toBe(0);
  });

  test('after a partial press the VR typed fills a cleared row stamped (screenshot, from-screenshot, with an order identity) are never ticked by New, Booked only or Match screenshots', () => {
    const stamped = (key: string, price: string) => sideWire(key, {
      price: myr(price), shares: 2, source: 'screenshot', handOnly: 'from-screenshot', orderPrice: myr(price), orderType: '매수/LOC', orderedShares: 2,
    });
    const day = groupWire('2026-12-11:buy', 1, {
      lines: [
        lineWire('new', sideWire('L10', { price: myr('19.00'), shares: 2 }), null),
        lineWire('new', sideWire('L11', { price: myr('18.90'), shares: 2 }), null),
        lineWire('booked-only', null, stamped('R5', '19.80')),
        lineWire('booked-only', null, stamped('R6', '19.70')),
        lineWire('booked-only', null, stamped('R7', '19.60')),
      ],
    });
    expect(categoryBoxes([day], 'bookedOnly')).toEqual([]);
    expect(counts([day])).toEqual({ new: 2, updates: 0, differs: 0, bookedOnly: 0 });
    expect(pressToggle([day], new Set(), 'bookedOnly').size).toBe(0);
    expect(sorted(matchScreenshots([day], new Set()))).toEqual(sorted(ids(day, 'L10', 'L11')));
    expect(sorted(openingTicks([day]))).toEqual(sorted(ids(day, 'L10', 'L11')));
  });

  test('a screenshot fill on a differs line (from-screenshot) is never replaced by Differs or Match screenshots; a hand tick of its box works', () => {
    const day = groupWire('2026-12-09:buy', 5, {
      lines: [
        lineWire('differs', sideWire('L80', { price: myr('36.00'), shares: 2 }), sideWire('R80', { price: myr('36.20'), shares: 2, source: 'screenshot', handOnly: 'from-screenshot' })),
        lineWire('differs', sideWire('L81', { price: myr('35.00'), shares: 2 }), sideWire('R81', { price: myr('35.20'), shares: 2, source: 'typed' })),
      ],
    });
    expect(categoryBoxes([day], 'differs')).toEqual([id(day, 'L81'), id(day, 'R81')]);
    expect(counts([day]).differs).toBe(1);
    expect(sorted(matchScreenshots([day], new Set()))).toEqual(sorted(ids(day, 'L81', 'R81')));
    expect(sorted(pressToggle([day], new Set(), 'differs'))).toEqual(sorted(ids(day, 'L81', 'R81')));
    expect(setBox([day], new Set(), id(day, 'R80'), true).has(id(day, 'R80'))).toBe(true);
  });

  test('tags do not change a line\'s category', () => {
    const tagged = groupWire('2026-12-09:buy', 5, {
      lines: [
        lineWire('new', sideWire('L50', { price: myr('10.00'), tags: [{ t: 'ib-label', label: 'differs', planShares: 4 }, { t: 'edited' }] }), null),
        lineWire('differs', sideWire('L51', { price: myr('9.00'), tags: [{ t: 'matches-order' }] }), sideWire('R51', { price: myr('9.10') })),
      ],
    });
    expect(categoryBoxes([tagged], 'new')).toEqual([id(tagged, 'L50')]);
    expect(categoryBoxes([tagged], 'differs')).toEqual([id(tagged, 'L51'), id(tagged, 'R51')]);
  });
});

describe('links between boxes', () => {
  test('an MR correction: ticking the left ticks the right; unticking the right unticks the left', () => {
    const both = setBox([M], new Set(), id(M, 'C7'), true);
    expect(sorted(both)).toEqual(sorted(ids(M, 'C7', 'R10')));
    expect(setBox([M], both, id(M, 'R10'), false).size).toBe(0);
    expect(sorted(setBox([M], both, id(M, 'C7'), false))).toEqual(sorted(ids(M, 'R10')));
    expect(sorted(setBox([M], new Set(), id(M, 'R10'), true))).toEqual(sorted(ids(M, 'R10')));
  });

  test('a notAlone right box is unticked with its left and cannot be ticked alone', () => {
    expect(setBox([M], new Set(), id(M, 'R11'), true).size).toBe(0);
    const left = setBox([M], new Set(), id(M, 'L12'), true);
    const both = setBox([M], left, id(M, 'R11'), true);
    expect(sorted(both)).toEqual(sorted(ids(M, 'L12', 'R11')));
    expect(setBox([M], both, id(M, 'L12'), false).size).toBe(0);
    expect(sorted(pressToggle([M], new Set(), 'updates'))).toEqual(sorted(ids(M, 'C7', 'R10', 'L12', 'R11')));
  });

  test('a plain right box with a plain left stays ticked when the left is unticked', () => {
    const both = pressToggle([O], new Set(), 'updates');
    expect(sorted(setBox([O], both, id(O, 'L2'), false))).toEqual(sorted(ids(O, 'R4')));
  });

  test('Nothing filled is exclusive with the order boxes', () => {
    const G = IB_ASSUMED_DAY;
    const orders = setBox([G], setBox([G], new Set(), id(G, 'A0'), true), id(G, 'A1'), true);
    expect(sorted(orders)).toEqual(sorted(ids(G, 'A0', 'A1')));
    const nothing = setBox([G], orders, id(G, 'N'), true);
    expect(sorted(nothing)).toEqual(sorted(ids(G, 'N')));
    const back = setBox([G], nothing, id(G, 'A2'), true);
    expect(sorted(back)).toEqual(sorted(ids(G, 'A2')));
  });

  test('New ticks Nothing filled only on an unflagged day whose close says nothing filled', () => {
    expect(categoryBoxes([IB_NOTHING_DAY], 'new')).toEqual([id(IB_NOTHING_DAY, 'N')]);
    expect(counts([IB_NOTHING_DAY]).new).toBe(1);
    expect(categoryBoxes([IB_FLAGGED_DAY], 'new')).toEqual([]);
    expect(categoryBoxes([IB_ASSUMED_DAY], 'new')).not.toContain(id(IB_ASSUMED_DAY, 'N'));
    expect(setBox([IB_FLAGGED_DAY], new Set(), id(IB_FLAGGED_DAY, 'N'), true).has(id(IB_FLAGGED_DAY, 'N'))).toBe(true);
  });

  test('New ticks the assumed orders the close says filled, not the others', () => {
    expect(categoryBoxes([IB_ASSUMED_DAY], 'new')).toEqual([id(IB_ASSUMED_DAY, 'A0'), id(IB_ASSUMED_DAY, 'A1')]);
  });

  test('an assumed order whose tag says it did not fill is not in New even when the server left it unflagged', () => {
    const lenient = {
      ...IB_ASSUMED_DAY,
      lines: IB_ASSUMED_DAY.lines.map((l) => (l.left?.key === 'A2' ? { ...l, left: { ...l.left, handOnly: null } } : l)),
    };
    expect(categoryBoxes([lenient], 'new')).toEqual([id(lenient, 'A0'), id(lenient, 'A1')]);
  });
});

describe('scopes', () => {
  test('a group link acts on its group only', () => {
    const groups = [O, M];
    expect(counts(groups, { groupKey: M.key })).toEqual({ new: 0, updates: 2, differs: 0, bookedOnly: 0 });
    expect(counts(groups, { runId: 5 })).toEqual(counts([O]));
    const next = pressToggle(groups, new Set(), 'updates', { runId: 9, groupKey: M.key });
    expect(sorted(next)).toEqual(sorted(ids(M, 'C7', 'R10', 'L12', 'R11')));
    expect(categoryBoxes(groups, 'updates', { runId: 5 })).toEqual([id(O, 'L2'), id(O, 'R4')]);
    const cleared = clearTicks(groups, new Set([...next, ...ids(O, 'L3')]), { runId: 9, groupKey: M.key });
    expect(sorted(cleared)).toEqual(sorted(ids(O, 'L3')));
  });
});

describe('carryOver', () => {
  const refreshed = (g: ViewGroupWire, version: string) => withVersion(g, version);

  test('keeps ticks on a shown key in an unchanged or refused group, drops the rest; new or changed groups open with New and Updates', () => {
    const prevGroups = [O, M, IB_ASSUMED_DAY];
    const on = new Set<TickId>([...ids(O, 'L2', 'R4', 'L5', 'R2'), ...ids(M, 'C7', 'R10'), ...ids(IB_ASSUMED_DAY, 'A2')]);

    const unchanged = carryOver({ groups: prevGroups, on, refusedDays: new Set() }, [O]);
    expect(sorted(unchanged)).toEqual(sorted(ids(O, 'L2', 'R4', 'L5', 'R2')));

    const changed = carryOver({ groups: prevGroups, on, refusedDays: new Set() }, [refreshed(O, 'ffffffffffffffff')]);
    expect(sorted(changed)).toEqual(sorted(ids(O, 'L3', 'L2', 'R4')));

    const refused = carryOver({ groups: prevGroups, on, refusedDays: new Set([`5:${O.day}`]) }, [refreshed(O, 'ffffffffffffffff')]);
    expect(sorted(refused)).toEqual(sorted(ids(O, 'L2', 'R4', 'L5', 'R2')));

    const otherRun = carryOver({ groups: prevGroups, on, refusedDays: new Set([`6:${O.day}`]) }, [refreshed(O, 'ffffffffffffffff')]);
    expect(sorted(otherRun)).toEqual(sorted(ids(O, 'L3', 'L2', 'R4')));

    const fresh = carryOver({ groups: prevGroups, on, refusedDays: new Set() }, [O, IB_NOTHING_DAY]);
    expect(sorted(fresh)).toEqual(sorted([...ids(O, 'L2', 'R4', 'L5', 'R2'), ...ids(IB_NOTHING_DAY, 'N')]));
  });

  test('a tick on a key that is no longer shown is dropped, and a notAlone right is kept only with its left', () => {
    const on = new Set<TickId>([...ids(O, 'L3', 'R2'), ...ids(M, 'L12', 'R11')]);
    const trimmed = { ...O, lines: O.lines.filter((l) => l.right?.key !== 'R2') };
    const trimmedM = { ...M, lines: M.lines.filter((l) => l.left?.key !== 'L12') };
    const out = carryOver({ groups: [O, M], on, refusedDays: new Set() }, [trimmed, trimmedM]);
    expect(sorted(out)).toEqual(sorted(ids(O, 'L3')));
    const aloneRight = carryOver({ groups: [M], on: ids(M, 'R11'), refusedDays: new Set() }, [M]);
    expect(aloneRight.size).toBe(0);
    const withLeft = carryOver({ groups: [M], on: ids(M, 'L12', 'R11'), refusedDays: new Set() }, [M]);
    expect(sorted(withLeft)).toEqual(sorted(ids(M, 'L12', 'R11')));
  });
});

describe('pressBodies', () => {
  test('sends every group with a tick or a same line, per run in run order', () => {
    const sameOnly = groupWire('2026-12-07:sell', 5, {
      lines: [lineWire('same', sideWire('L60', { side: 'sell', price: myr('5.00'), disabled: 'same' }), sideWire('R60', { side: 'sell', price: myr('5.00'), disabled: 'same' }))],
    });
    const idle = groupWire('2026-12-06:buy', 5, { lines: [lineWire('new', sideWire('L61', { price: myr('5.00') }), null)] });
    const on = new Set<TickId>([...openingTicks([O]), ...ids(O, 'R2'), ...ids(M, 'L12')]);
    const bodies = pressBodies([M, O, sameOnly, idle], on, new Map(), new Set());
    expect(bodies.map((b) => b.runId)).toEqual([5, 9]);
    const run5 = bodies[0]!.body.groups;
    expect(run5.map((g) => g.day)).toEqual(['2026-12-08', '2026-12-07']);
    expect(run5[0]).toEqual({ day: '2026-12-08', side: 'buy', version: O.version, take: [{ key: 'L2' }, { key: 'L3' }], delete: ['R2', 'R4'], settle: null, keep: [] });
    expect(run5[1]).toEqual({ day: '2026-12-07', side: 'sell', version: sameOnly.version, take: [], delete: [], settle: null, keep: [] });
    expect(bodies[1]!.body.groups).toHaveLength(1);
    expect(bodies[1]!.body.groups[0]!.take.map((t) => t.key)).toEqual(['L12']);
    expect('accept' in bodies[0]!.body).toBe(false);
  });

  test('a same line whose boxes are greyed run-closed does not send its group', () => {
    const closed = groupWire('2026-12-07:sell', 5, {
      lines: [lineWire('same', sideWire('C60', { side: 'sell', price: myr('5.00'), disabled: 'run-closed' }), sideWire('R60', { side: 'sell', price: myr('5.00'), disabled: 'run-closed' }))],
    });
    expect(pressBodies([closed], new Set(), new Map(), new Set())).toEqual([]);
  });

  test('settle filled [] for Nothing filled and the ticked order indexes otherwise; an assumed day with neither is left out', () => {
    const G = IB_ASSUMED_DAY;
    const orders = pressBodies([G], ids(G, 'A1', 'A0'), new Map(), new Set());
    expect(orders[0]!.body.groups[0]).toEqual({ day: G.day, side: null, version: G.version, take: [], delete: [], settle: { filled: [0, 1] }, keep: [] });
    const nothing = pressBodies([IB_NOTHING_DAY], ids(IB_NOTHING_DAY, 'N'), new Map(), new Set());
    expect(nothing[0]!.body.groups[0]!.settle).toEqual({ filled: [] });
    expect(pressBodies([G, IB_NOTHING_DAY], new Set(), new Map(), new Set())).toEqual([]);
  });

  test('a bucket pick travels with a booking left alone, never with a replace; a keep never travels with an untaken row', () => {
    const pick: BucketPick = { bucketIdx: 2, bucketIntent: 'add' };
    const picks = new Map<TickId, BucketPick>([[id(O, 'L3'), pick], [id(O, 'L2'), pick], [id(O, 'L1'), pick]]);
    const keeps = new Set<TickId>([id(O, 'L3'), id(O, 'L1')]);
    const [only] = pressBodies([O], openingTicks([O]), picks, keeps);
    const group = only!.body.groups[0]!;
    expect(group.take).toEqual([{ key: 'L2' }, { key: 'L3', bucketIdx: 2, bucketIntent: 'add' }]);
    expect(group.keep).toEqual(['L3']);
  });

  test('a null pick leaves its fields out', () => {
    const picks = new Map<TickId, BucketPick>([[id(O, 'L3'), { bucketIdx: null, bucketIntent: null }]]);
    const [body] = pressBodies([O], new Set([id(O, 'L3')]), picks, new Set());
    expect(body!.body.groups[0]!.take).toEqual([{ key: 'L3' }]);
  });

  test('the accept of the press goes on an IB body only; a VR body has none', () => {
    const accept = { day: IB_ASSUMED_DAY.day, acceptEarlyLoss: true };
    const on = new Set([id(O, 'L3'), id(IB_ASSUMED_DAY, 'A0')]);
    const bodies = pressBodies([O, IB_ASSUMED_DAY], on, new Map(), new Set(), accept);
    expect(bodies.map((b) => [b.runId, b.body.accept])).toEqual([[5, undefined], [7, accept]]);
    expect('accept' in bodies[0]!.body).toBe(false);
    expect(pressBodies([IB_ASSUMED_DAY], on, new Map(), new Set(), null)[0]!.body).not.toHaveProperty('accept');
  });

  test('a ticked MR correction goes as a take with its fill as a delete', () => {
    const [body] = pressBodies([M], new Set([id(M, 'C7'), id(M, 'R10')]), new Map(), new Set());
    expect(body!.body.groups[0]).toMatchObject({ take: [{ key: 'C7' }], delete: ['R10'] });
  });
});
