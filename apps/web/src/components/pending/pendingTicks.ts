// The tick model of the pending review (spec D13 to D15): which boxes each button ticks, the toggles' states, the links between boxes and the
// carry-over of ticks after a re-read, and the press bodies built from the ticks. Pure: no React, no I/O.
import type { PressBodyWire, PressGroupWire, TakeTickWire, ViewGroupWire, ViewLineWire, ViewSideWire } from './pendingViewTypes';

/** `${group.key}#${sideKey}`; the "Nothing filled" box of an IB assumed day: `${group.key}#N`. */
export type TickId = string;
export type Category = 'new' | 'updates' | 'differs' | 'bookedOnly';
export type ToggleState = 'on' | 'off' | 'mixed';
/** Absent: the whole view. */
export interface Scope { runId?: number; groupKey?: string }
export interface BucketPick { bucketIdx: number | null; bucketIntent: 'start' | 'add' | null }

export const CATEGORIES: readonly Category[] = ['new', 'updates', 'differs', 'bookedOnly'];
export const NOTHING_KEY = 'N';

export const tickId = (g: ViewGroupWire, key: string): TickId => `${g.key}#${key}`;
export const isAssumedKey = (key: string): boolean => /^A\d+$/.test(key);
/** An MR correction's left side, `C<correctionId>`. */
export const isCorrectionKey = (key: string): boolean => key.startsWith('C');
/** A `same` line leaves the list on a press only when its left side is greyed as `same`; a `same` row greyed for another reason stays waiting. */
export const clearsOnPress = (line: ViewLineWire): boolean => line.kind === 'same' && line.left?.disabled === 'same';
const inScope = (g: ViewGroupWire, scope?: Scope): boolean =>
  (scope?.runId === undefined || g.runId === scope.runId) && (scope?.groupKey === undefined || g.key === scope.groupKey);

/** A box a button may tick: not greyed and not hand only. */
const tickable = (s: ViewSideWire | null): s is ViewSideWire => s !== null && s.disabled === null && s.handOnly === null;
/** An assumed order only counts for "New" when the close says it filled. */
const closeSaysFilled = (s: ViewSideWire): boolean =>
  !isAssumedKey(s.key) || s.tags.some((t) => t.t === 'assumed' && t.outcome === 'filled');

interface Box { g: ViewGroupWire; line: ViewLineWire | null; place: 'left' | 'right' | 'nothing'; side: ViewSideWire | null }
type Index = Map<TickId, Box>;

function indexOf(groups: readonly ViewGroupWire[]): Index {
  const ix: Index = new Map();
  for (const g of groups) {
    for (const line of g.lines) {
      if (line.left !== null) ix.set(tickId(g, line.left.key), { g, line, place: 'left', side: line.left });
      if (line.right !== null) ix.set(tickId(g, line.right.key), { g, line, place: 'right', side: line.right });
    }
    if (g.assumed !== null) ix.set(tickId(g, NOTHING_KEY), { g, line: null, place: 'nothing', side: null });
  }
  return ix;
}

/** The units of a category: a one-box unit for "New" and "Booked only", a [left, right] unit for a line of "Updates" or "Differs". */
function unitsOf(groups: readonly ViewGroupWire[], cat: Category, scope?: Scope): TickId[][] {
  const out: TickId[][] = [];
  for (const g of groups) {
    if (!inScope(g, scope)) continue;
    for (const { kind, left, right } of g.lines) {
      if (cat === 'new' && kind === 'new' && tickable(left) && closeSaysFilled(left)) out.push([tickId(g, left.key)]);
      else if (cat === 'bookedOnly' && kind === 'booked-only' && tickable(right)) out.push([tickId(g, right.key)]);
      else if (((cat === 'updates' && kind === 'update') || (cat === 'differs' && kind === 'differs')) && tickable(left) && closeSaysFilled(left) && tickable(right)) {
        out.push([tickId(g, left.key), tickId(g, right.key)]);
      }
    }
    if (cat === 'new' && g.assumed !== null && g.assumed.nothing.byNew && g.assumed.nothing.handOnly === null) out.push([tickId(g, NOTHING_KEY)]);
  }
  return out;
}

/** The boxes a category's button ticks. */
export function categoryBoxes(groups: readonly ViewGroupWire[], cat: Category, scope?: Scope): TickId[] {
  return unitsOf(groups, cat, scope).flat();
}

/** The number on a toggle: the lines of its category (a "Nothing filled" box counts for one). */
export function counts(groups: readonly ViewGroupWire[], scope?: Scope): Record<Category, number> {
  return Object.fromEntries(CATEGORIES.map((c) => [c, unitsOf(groups, c, scope).length])) as Record<Category, number>;
}

/** The lines of a category that are ticked as its button ticks them: the "{on} of {n}" a pressed button says. */
export function tickedLines(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, cat: Category, scope?: Scope): number {
  return unitsOf(groups, cat, scope).filter((unit) => unit.every((id) => on.has(id))).length;
}

/** An order box of an assumed day is ticked: "Nothing filled" then stays as it is (a hand tick is not undone by a button). */
export function assumedOrderTicked(g: ViewGroupWire, on: ReadonlySet<TickId>): boolean {
  return g.lines.some((l) => l.left !== null && isAssumedKey(l.left.key) && on.has(tickId(g, l.left.key)));
}

/** The boxes a button may tick now: the category's, less "Nothing filled" where an order is ticked. */
function tickableNow(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, ix: Index, cat: Category, scope?: Scope): TickId[] {
  return categoryBoxes(groups, cat, scope).filter((id) => {
    const box = ix.get(id);
    return !(box?.place === 'nothing' && assumedOrderTicked(box.g, on));
  });
}

export function toggleState(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, cat: Category, scope?: Scope): ToggleState {
  const ids = tickableNow(groups, on, indexOf(groups), cat, scope);
  if (ids.length === 0) return 'off';
  const ticked = ids.filter((id) => on.has(id)).length;
  return ticked === ids.length ? 'on' : ticked === 0 ? 'off' : 'mixed';
}

/** Sets one box and the boxes it is linked to (D14, D15); a greyed box, or a `notAlone` right box with its left off, does not tick. */
function put(ix: Index, on: Set<TickId>, id: TickId, value: boolean): void {
  const box = ix.get(id);
  if (box === undefined) return;
  const { g, line, place, side } = box;
  const leftId = line?.left == null ? null : tickId(g, line.left.key);
  const rightId = line?.right == null ? null : tickId(g, line.right.key);
  if (!value) {
    on.delete(id);
    if (place === 'left' && rightId !== null && line!.right!.notAlone !== null) on.delete(rightId);
    if (place === 'right' && leftId !== null && isCorrectionKey(line!.left!.key)) on.delete(leftId);
    return;
  }
  if (side !== null && side.disabled !== null) return;
  if (place === 'right' && side!.notAlone !== null && !(leftId !== null && on.has(leftId))) return;
  on.add(id);
  if (place === 'nothing') {
    for (const l of g.lines) if (l.left !== null && isAssumedKey(l.left.key)) on.delete(tickId(g, l.left.key));
  } else if (place === 'left') {
    if (isAssumedKey(side!.key)) on.delete(tickId(g, NOTHING_KEY));
    if (isCorrectionKey(side!.key) && rightId !== null && line!.right!.disabled === null) on.add(rightId);
  }
}

/** Sets one box, with its links: an MR correction's right box goes with its left, a `notAlone` right box leaves with its left, "Nothing filled" and the orders exclude each other. */
export function setBox(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, id: TickId, value: boolean): Set<TickId> {
  const next = new Set(on);
  put(indexOf(groups), next, id, value);
  return next;
}

/** Pressing a toggle: an on toggle unticks its category, an off or mixed one ticks it (never "Nothing filled" over a ticked order). */
export function pressToggle(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, cat: Category, scope?: Scope): Set<TickId> {
  const next = new Set(on);
  const ix = indexOf(groups);
  const turnOn = toggleState(groups, on, cat, scope) !== 'on';
  for (const id of tickableNow(groups, on, ix, cat, scope)) put(ix, next, id, turnOn);
  return next;
}

/**
 * "Match screenshots": every category on; boxes outside the categories stay as they were. "Nothing filled" is not ticked in a group with an order
 * ticked (it would untick that order, hand tick included).
 */
export function matchScreenshots(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, scope?: Scope): Set<TickId> {
  const next = new Set(on);
  const ix = indexOf(groups);
  for (const cat of CATEGORIES) {
    for (const id of categoryBoxes(groups, cat, scope)) {
      const box = ix.get(id);
      if (box?.place === 'nothing' && assumedOrderTicked(box.g, next)) continue;
      put(ix, next, id, true);
    }
  }
  return next;
}

/** "Clear": every box of the scope unticked, hand ticks included. */
export function clearTicks(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>, scope?: Scope): Set<TickId> {
  if (scope === undefined || (scope.runId === undefined && scope.groupKey === undefined)) return new Set();
  const next = new Set(on);
  for (const [id, box] of indexOf(groups)) if (inScope(box.g, scope)) next.delete(id);
  return next;
}

/** What the view opens with: New and Updates on (D14). */
export function openingTicks(groups: readonly ViewGroupWire[], scope?: Scope): Set<TickId> {
  const next = new Set<TickId>();
  const ix = indexOf(groups);
  for (const cat of ['new', 'updates'] as const) for (const id of categoryBoxes(groups, cat, scope)) put(ix, next, id, true);
  return next;
}

/** After a re-read, a group stays as the owner left it when it was shown before with the same version, or its day was refused. */
function staysAsLeft(prev: { groups: readonly ViewGroupWire[]; refusedDays: ReadonlySet<string> }): (g: ViewGroupWire) => boolean {
  const before = new Map(prev.groups.map((g) => [`${g.runId}:${g.key}`, g.version]));
  return (g) => {
    const old = before.get(`${g.runId}:${g.key}`);
    return old !== undefined && (old === g.version || prev.refusedDays.has(`${g.runId}:${g.day}`));
  };
}

/**
 * After a re-read (D14): a tick stays on a key still shown in a group whose version is unchanged, or whose day was refused (`refusedDays` holds
 * `${runId}:${day}`); a group that is new, or whose version changed, opens with New and Updates.
 */
export function carryOver(
  prev: { groups: readonly ViewGroupWire[]; on: ReadonlySet<TickId>; refusedDays: ReadonlySet<string> },
  next: readonly ViewGroupWire[],
): Set<TickId> {
  const stays = staysAsLeft(prev);
  const out = new Set<TickId>();
  for (const g of next) {
    if (!stays(g)) {
      for (const id of openingTicks([g])) out.add(id);
      continue;
    }
    const keep = (id: TickId, s: ViewSideWire | null): void => { if (s !== null && s.disabled === null && prev.on.has(id)) out.add(id); };
    for (const { left, right } of g.lines) {
      if (left !== null) keep(tickId(g, left.key), left);
      if (right !== null && (right.notAlone === null || (left !== null && out.has(tickId(g, left.key))))) keep(tickId(g, right.key), right);
    }
    if (g.assumed !== null && prev.on.has(tickId(g, NOTHING_KEY))) out.add(tickId(g, NOTHING_KEY));
  }
  return out;
}

/**
 * The bucket picks after a re-read: a pick stays on a left row still shown and not greyed, in a group whose version is unchanged. A group
 * that reads differently loses its picks, also when its day was refused and its ticks stay: its bucket choices may have changed.
 */
export function carryPicks(
  prev: { groups: readonly ViewGroupWire[]; picks: ReadonlyMap<TickId, BucketPick> },
  next: readonly ViewGroupWire[],
): Map<TickId, BucketPick> {
  const before = new Map(prev.groups.map((g) => [`${g.runId}:${g.key}`, g.version]));
  const out = new Map<TickId, BucketPick>();
  for (const g of next) {
    if (before.get(`${g.runId}:${g.key}`) !== g.version) continue;
    for (const { left } of g.lines) {
      if (left === null || left.disabled !== null) continue;
      const pick = prev.picks.get(tickId(g, left.key));
      if (pick !== undefined) out.set(tickId(g, left.key), pick);
    }
  }
  return out;
}

/**
 * The press bodies (D19), one per run in ascending run id. A group goes in when it has a tick or a `same` line (an assumed day: a tick). An assumed
 * day sends `settle: { filled: [indexes] }` for its ticked orders, or `{ filled: [] }` for "Nothing filled". A bucket pick travels with a left key
 * that is booked on its own (a replace or an applied correction takes none); a keep travels only with a taken row. `accept` is IB's: it goes only
 * on a body whose groups are IB days (no side), because the server refuses it elsewhere.
 */
export function pressBodies(
  groups: readonly ViewGroupWire[],
  on: ReadonlySet<TickId>,
  picks: ReadonlyMap<TickId, BucketPick>,
  keeps: ReadonlySet<TickId>,
  accept?: PressBodyWire['accept'],
): { runId: number; body: PressBodyWire }[] {
  const byRun = new Map<number, PressGroupWire[]>();
  for (const g of groups) {
    const take: TakeTickWire[] = [];
    const del: string[] = [];
    const keep: string[] = [];
    const filled: number[] = [];
    for (const { left, right } of g.lines) {
      const rightOn = right !== null && on.has(tickId(g, right.key));
      if (rightOn) del.push(right.key);
      if (left === null || !on.has(tickId(g, left.key))) continue;
      if (isAssumedKey(left.key)) { filled.push(Number(left.key.slice(1))); continue; }
      const pick = rightOn ? undefined : picks.get(tickId(g, left.key));
      take.push({
        key: left.key,
        ...(pick !== undefined && pick.bucketIdx !== null ? { bucketIdx: pick.bucketIdx } : {}),
        ...(pick !== undefined && pick.bucketIntent !== null ? { bucketIntent: pick.bucketIntent } : {}),
      });
      if (left.key.startsWith('L') && keeps.has(tickId(g, left.key))) keep.push(left.key);
    }
    const nothing = g.assumed !== null && on.has(tickId(g, NOTHING_KEY));
    const settle = filled.length > 0 ? { filled: filled.sort((a, b) => a - b) } : nothing ? { filled: [] } : null;
    const hasSame = g.assumed === null && g.lines.some(clearsOnPress);
    if (take.length === 0 && del.length === 0 && settle === null && !hasSame) continue;
    byRun.set(g.runId, [...(byRun.get(g.runId) ?? []), { day: g.day, side: g.side, version: g.version, take, delete: del, settle, keep }]);
  }
  return [...byRun.entries()]
    .sort(([a], [b]) => a - b)
    .map(([runId, list]) => ({
      runId,
      body: { groups: list, ...(accept !== undefined && accept !== null && list.every((g) => g.side === null) ? { accept } : {}) },
    }));
}
