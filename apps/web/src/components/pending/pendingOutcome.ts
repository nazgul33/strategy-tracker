// What the ticks do (spec D16, D17): the outcome words of the middle column, and the figures of the footer. Pure: no React, no I/O.
import { isAssumedKey, isCorrectionKey, NOTHING_KEY, tickId, type TickId } from './pendingTicks';
import type { ViewGroupWire, ViewLineWire, ViewSideWire } from './pendingViewTypes';

/** The catalog key is `pendingView.out.<key>`. */
export type OutcomeKey =
  | 'book' | 'bookAsFilled' | 'maybeDuplicate' | 'staysWaiting' | 'handOnly' | 'notFilled' | 'staysAssumed' | 'nothingFilled'
  | 'delete' | 'keep' | 'staysBooked' | 'replace' | 'replaceInPlace' | 'applyChange' | 'twice' | 'deleteOnly' | 'keepBooked' | 'bookKeepBoth' | 'alreadyBooked';

/** A `same` line leaves the list on a press only when its left side is greyed as `same`; a `same` row greyed for another reason stays waiting. */
const clearsOnPress = (line: ViewLineWire): boolean => line.kind === 'same' && line.left?.disabled === 'same';
const isAssumed = (s: ViewSideWire | null): boolean => s !== null && (s.badge === 'assumed' || isAssumedKey(s.key));
const isMarked = (s: ViewSideWire | null): boolean => s !== null && (s.handOnly === 'marked' || s.tags.some((t) => t.t === 'mark'));

/**
 * The outcome of one line for its two boxes (`l` the left, `r` the right). `amber` warns: a line that books the same order twice, or a marked row
 * that may be a duplicate. `dayHasTick`: an IB assumed day has an order or "Nothing filled" ticked (an unticked order then did not fill).
 */
export function lineOutcome(
  line: ViewLineWire, l: boolean, r: boolean, ctx: { strategy: 'mr' | 'vr' | 'ib'; dayHasTick: boolean },
): { key: OutcomeKey; amber: boolean } {
  const out = (key: OutcomeKey, amber = false): { key: OutcomeKey; amber: boolean } => ({ key, amber });
  const { left, right } = line;
  const inPlace = (): OutcomeKey => (ctx.strategy !== 'mr' ? 'replace' : left !== null && isCorrectionKey(left.key) ? 'applyChange' : 'replaceInPlace');
  switch (line.kind) {
    case 'same':
      return out('alreadyBooked');
    case 'new':
      if (l) return isAssumed(left) ? out('bookAsFilled') : isMarked(left) ? out('maybeDuplicate', true) : out('book');
      if (isAssumed(left)) return out(ctx.dayHasTick ? 'notFilled' : 'staysAssumed');
      return out(left !== null && left.handOnly !== null ? 'handOnly' : 'staysWaiting');
    case 'booked-only':
      return r ? out('delete') : out(right !== null && right.disabled !== null ? 'staysBooked' : 'keep');
    case 'update':
      if (l && r) return out(inPlace());
      return l ? out('twice', true) : r ? out('deleteOnly') : out('keepBooked');
    case 'differs':
      if (l && r) return out(ctx.strategy === 'mr' ? 'replaceInPlace' : 'replace');
      return l ? out('bookKeepBoth') : r ? out('deleteOnly') : out('keepBooked');
  }
}

/** The "Nothing filled" box of an IB assumed day: what it says with its own tick and the orders'. */
export function nothingOutcome(ticked: boolean, anyOrderTicked: boolean): OutcomeKey | null {
  if (ticked) return 'nothingFilled';
  return anyOrderTicked ? null : 'staysAssumed';
}

export interface GroupSummary {
  books: number;
  deletes: number;
  netShares: number;
  /** Myriadths: booked shares times price, less deleted shares times price (a replace counts both). */
  amount: bigint;
  /** The group's booked lines after the press: right lines, less the deletes, plus the books. */
  after: number;
  ib: { bought: number; sold: number; notFilled: number; nothing: boolean; staysAssumed: boolean } | null;
}

const worth = (s: ViewSideWire): bigint => BigInt(s.shares) * (s.price === null ? 0n : BigInt(s.price));

/** What the ticks of one group book and delete (D17). An IB day (no side) also counts the shares bought and sold and its assumed orders. */
export function groupSummary(g: ViewGroupWire, on: ReadonlySet<TickId>): GroupSummary {
  let books = 0, deletes = 0, netShares = 0, bought = 0, sold = 0, rights = 0, orders = 0, orderTicks = 0;
  let amount = 0n;
  for (const { kind, left, right } of g.lines) {
    if (right !== null) rights += 1;
    if (kind === 'same') continue;
    const l = left !== null && on.has(tickId(g, left.key));
    const r = right !== null && on.has(tickId(g, right.key));
    if (left !== null && isAssumedKey(left.key)) { orders += 1; if (l) orderTicks += 1; }
    if (l) {
      books += 1;
      netShares += left!.shares;
      amount += worth(left!);
      if (left!.side === 'buy') bought += left!.shares; else sold += left!.shares;
    }
    if (r) { deletes += 1; netShares -= right!.shares; amount -= worth(right!); }
  }
  const nothing = g.assumed !== null && on.has(tickId(g, NOTHING_KEY));
  const staysAssumed = g.assumed !== null && !nothing && orderTicks === 0;
  return {
    books, deletes, netShares, amount, after: rights - deletes + books,
    ib: g.side === null ? { bought, sold, notFilled: orderTicks > 0 ? orders - orderTicks : 0, nothing, staysAssumed } : null,
  };
}

/** What the confirm step lists for one group (D23, D29). A replace and an applied correction are lines with both boxes ticked. */
export interface StepLists {
  books: ViewLineWire[];
  deletes: ViewLineWire[];
  replaces: ViewLineWire[];
  /** MR: a correction with both boxes ticked. */
  applies: ViewLineWire[];
  /** IB assumed day: the ticked orders, and the orders the settle writes as not filled. */
  settles: ViewSideWire[];
  notFilled: ViewSideWire[];
  nothing: boolean;
  /** The `same` rows that leave the list. */
  clears: number;
  /** The `update` lines booked without their fill deleted. */
  twice: ViewLineWire[];
  /** The ticked rows whose screenshot may be kept: edited, with a stored image that is not kept yet. */
  keepable: ViewSideWire[];
}

export function stepLists(g: ViewGroupWire, on: ReadonlySet<TickId>): StepLists {
  const out: StepLists = { books: [], deletes: [], replaces: [], applies: [], settles: [], notFilled: [], nothing: false, clears: 0, twice: [], keepable: [] };
  const unticked: ViewSideWire[] = [];
  for (const line of g.lines) {
    const { kind, left, right } = line;
    const l = left !== null && on.has(tickId(g, left.key));
    const r = right !== null && on.has(tickId(g, right.key));
    if (left !== null && isAssumedKey(left.key)) {
      (l ? out.settles : unticked).push(left);
      continue;
    }
    if (kind === 'same') {
      if (clearsOnPress(line)) out.clears += 1;
      continue;
    }
    if (l && r) (isCorrectionKey(left.key) ? out.applies : out.replaces).push(line);
    else if (l) out.books.push(line);
    else if (r) out.deletes.push(line);
    if (l && !r && kind === 'update') out.twice.push(line);
    if (l && left.key.startsWith('L') && left.edited && left.hasImage && !left.imageKept) out.keepable.push(left);
  }
  out.nothing = g.assumed !== null && on.has(tickId(g, NOTHING_KEY));
  if (out.nothing || out.settles.length > 0) out.notFilled = unticked;
  return out;
}

/** A group the press changes nothing in: the confirm step leaves it out. */
export const stepIsEmpty = (s: StepLists): boolean =>
  s.books.length + s.deletes.length + s.replaces.length + s.applies.length + s.settles.length + s.clears === 0 && !s.nothing;

export interface FooterTotals { book: number; delete: number; ticked: number; cleared: number; staysWaiting: number; twice: number }

/** The footer's totals over every group shown (D17). */
export function footerTotals(groups: readonly ViewGroupWire[], on: ReadonlySet<TickId>): FooterTotals {
  const t: FooterTotals = { book: 0, delete: 0, ticked: 0, cleared: 0, staysWaiting: 0, twice: 0 };
  for (const g of groups) {
    const sum = groupSummary(g, on);
    t.book += sum.books;
    t.delete += sum.deletes;
    if (g.assumed !== null && on.has(tickId(g, NOTHING_KEY))) t.ticked += 1;
    for (const line of g.lines) {
      const { kind, left, right } = line;
      const l = left !== null && on.has(tickId(g, left.key));
      const r = right !== null && on.has(tickId(g, right.key));
      t.ticked += (l ? 1 : 0) + (r ? 1 : 0);
      if (left === null || isAssumedKey(left.key)) continue;
      if (kind === 'same' && clearsOnPress(line)) t.cleared += 1;
      else if (!l) t.staysWaiting += 1;
      if (kind === 'update' && l && !r) t.twice += 1;
    }
  }
  return t;
}
