// The words of the pending review (spec D4, D5, D11, D16, D26, D34): a side as a sentence, the label of its box, the note of a line, why a box is
// greyed or hand only, and the figures two sides differ in. Pure: no React, no I/O.
import type { Translate } from '../../errortext';
import { centsUsd } from '../../format';
import type { Lang } from '../../i18n';
import type { OutcomeKey } from './pendingOutcome';
import { readPriceUsd } from './pendingText';
import { assumedOrderTicked, isAssumedKey, isCorrectionKey, NOTHING_KEY, tickId, type TickId } from './pendingTicks';
import type { HandOnlyWire, LineKind, PairWhyWire, SideWire, ViewGroupWire, ViewLineWire, ViewSideWire, ViewTagWire } from './pendingViewTypes';

export type Place = 'left' | 'right';
export type Figure = 'order' | 'shares' | 'fill' | 'fee';
export type Tone = 'dim' | 'pos' | 'dng' | 'warn';

/** `booked-only` -> `bookedOnly`: a wire code as the catalog keys spell it. */
const camel = (code: string): string => code.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
const tagOf = <T extends ViewTagWire['t']>(s: ViewSideWire, name: T): Extract<ViewTagWire, { t: T }> | undefined =>
  s.tags.find((tag): tag is Extract<ViewTagWire, { t: T }> => tag.t === name);

export const kindKey = (kind: LineKind): string => `pendingView.kind.${camel(kind)}`;
export const sideWord = (t: Translate, side: SideWire): string => t(side === 'buy' ? 'orderSideBuy' : 'orderSideSell');
export const priceText = (price: string | null): string => (price === null ? '—' : readPriceUsd(price));
export const feeText = (t: Translate, fee: number | null): string => (fee === null ? t('pendingFeeAuto') : centsUsd(fee));
/** A stored bucket is its index, as everywhere on the wire; it is shown from 1. */
const bucketNo = (s: ViewSideWire): number => (s.bucket ?? 0) + 1;

/** An order as its type and price: "MOC", "LOC $44.00", "LMT $47.00"; a type the catalog does not know is shown as read. */
export function orderWords(t: Translate, order: { type: string | null; price: string | null }): string {
  const key = `pendingView.type.${order.type}`;
  const type = order.type === null ? '' : t(key) === key ? order.type : t(key);
  return [type, order.price === null ? '' : priceText(order.price)].filter((part) => part !== '').join(' ');
}

/** The order of a side: an assumed order's type comes with its tag, a row's or a fill's with its figures. */
export const sideOrderWords = (t: Translate, s: ViewSideWire): string =>
  orderWords(t, { type: tagOf(s, 'assumed')?.type ?? s.orderType, price: s.orderPrice });

/** A side as a sentence names it: "Buy 3 @ $44.39"; an assumed order by what was sent, "Buy 4 MOC". */
export function fillWords(t: Translate, s: ViewSideWire): string {
  const side = sideWord(t, s.side);
  if (isAssumedKey(s.key)) return t('pendingView.fillOrder', { side, shares: s.shares, order: sideOrderWords(t, s) });
  return t('pendingView.fill', { side, shares: s.shares, price: priceText(s.price) });
}

/** Where a side comes from: "shot 2", "assumed" or "correction" on the left; the source, or MR's bucket, on the right. */
export function sourceWord(t: Translate, s: ViewSideWire, place: Place): string {
  if (place === 'left') {
    if (s.badge === 'assumed') return t('pendingView.ib.assumedBadge');
    if (isCorrectionKey(s.key)) return t('pendingView.source.correction');
    if (s.source === 'broker') return t('pendingView.source.broker');
    return s.shot === null ? t('pendingView.source.screenshot') : t('pendingView.shot', { n: s.shot });
  }
  if (s.bucket !== null) return t('bucketLabel', { n: bucketNo(s) });
  return s.source === null ? '—' : t(`pendingView.source.${s.source}`);
}

/** The label of a box (D34): its action and its fill. */
export function boxLabel(t: Translate, s: ViewSideWire, place: Place, g: ViewGroupWire): string {
  const fill = fillWords(t, s);
  if (place === 'right') return t('pendingView.aria.delete', { fill, date: g.day, source: sourceWord(t, s, 'right') });
  if (isAssumedKey(s.key)) return t('pendingView.aria.assumed', { fill, date: g.day });
  return t('pendingView.aria.take', { fill, date: g.day, source: sourceWord(t, s, 'left') });
}

/** Why no button ticks a box (D13). An undated row says the day it was put on when its screenshot gave one. */
export function handOnlyText(t: Translate, why: HandOnlyWire, s?: ViewSideWire): string {
  if (why === 'crossed' && s !== undefined && isCorrectionKey(s.key)) return t('pendingView.why.crossedCorrection');
  if (why !== 'undated') return t(`pendingView.why.${camel(why)}`);
  const put = s === undefined ? undefined : tagOf(s, 'undated');
  return put === undefined || !put.placed ? t('pendingView.why.undatedAlone') : t('pendingView.why.undated', { day: put.day, n: put.shot });
}

/** Why a box is greyed (D5), or hand only (D13); null for a box any button may tick. `leftOn`: the left box of the side's line is ticked. */
export function sideReason(t: Translate, s: ViewSideWire, place: Place, leftOn: boolean): string | null {
  // An account row's date is its order's trading day, so it waits for that day: editing it would book the fill a day early.
  if (s.disabled === 'after-today' && s.source === 'broker') return t('pendingView.off.afterTodayAccount', { date: s.filledOn });
  if (s.disabled !== null) return t(`pendingView.off.${camel(s.disabled)}`, { n: bucketNo(s) });
  if (place === 'right' && s.notAlone !== null && !leftOn) return t('pendingView.off.notLastAlone', { n: bucketNo(s) });
  return s.handOnly === null ? null : handOnlyText(t, s.handOnly, s);
}

/** A signed amount in myriadths as "+$0.05" or "−$0.05". */
export const signedUsd = (myriadths: string | bigint): string => {
  const value = BigInt(myriadths);
  return `${value < 0n ? '−' : '+'}${readPriceUsd((value < 0n ? -value : value).toString())}`;
};
/** A change in a count as "+3", "−3" or "0". */
export const signedCount = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/** "Tue", in the page's language; a trade day has no zone. */
export const weekdayOf = (day: string, lang: Lang): string =>
  new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** A group's day as its head words it: "TQQQ · Tue 2026-12-08", or "Tue 2026-12-08" on a page of one ticker. */
export function groupDayWords(t: Translate, lang: Lang, g: ViewGroupWire, ticker: string | null): string {
  const date = { weekday: weekdayOf(g.day, lang), date: g.day };
  return ticker === null ? t('pendingView.group.headDay', date) : t('pendingView.group.head', { ticker, ...date });
}

/**
 * A group as a sentence names it (the footer, the confirm step, the line under the toolbar): "Buy TQQQ · Tue 2026-12-08", "IB day Mon 2026-12-14".
 * `run` goes in front on a page of several runs.
 */
export function groupName(t: Translate, lang: Lang, g: ViewGroupWire, ticker: string | null = null, run: string | null = null): string {
  const name = `${g.side === null ? t('pendingView.ib.day') : sideWord(t, g.side)} ${groupDayWords(t, lang, g, ticker)}`;
  return run === null ? name : `${run} · ${name}`;
}

/** A run in a sentence: "MR run #12". */
export const runName = (t: Translate, strategy: string, runId: number): string => t('pendingView.run.name', { strategy: strategy.toUpperCase(), id: runId });

/** The short note beside a line's kind (D16): what differs between its sides, or what the close says of an assumed order (D8). */
export function noteText(t: Translate, line: ViewLineWire): string | null {
  const { note, left } = line;
  const parts: string[] = [];
  if (note?.shares !== undefined) parts.push(t('pendingView.note.shares', { from: note.shares[0], to: note.shares[1] }));
  if (note?.fill !== undefined) parts.push(t('pendingView.note.fill', { amount: signedUsd(note.fill) }));
  if (note?.fee !== undefined) {
    parts.push(t(note.fee[1] === null ? 'pendingView.note.feeToAuto' : 'pendingView.note.fee', { from: feeText(t, note.fee[0]), to: feeText(t, note.fee[1]) }));
  }
  if (note?.apart !== undefined) parts.push(t('pendingView.note.apart', { amount: priceText(note.apart) }));
  const says = left === null ? null : (tagOf(left, 'assumed')?.closeSays ?? null);
  if (says !== null) parts.push(t(`pendingView.note.${camel(says)}`));
  return parts.length === 0 ? null : parts.join(', ');
}

/** The figures that differ between the two sides of an `update` or `differs` line (D32). A figure one side lacks is not compared. */
export function differingFigures(line: ViewLineWire): ReadonlySet<Figure> {
  const out = new Set<Figure>();
  const { left, right } = line;
  if (left === null || right === null || (line.kind !== 'update' && line.kind !== 'differs')) return out;
  const differ = <T>(a: T | null, b: T | null): boolean => a !== null && b !== null && a !== b;
  if (differ(left.orderPrice, right.orderPrice)) out.add('order');
  if (left.shares !== right.shares) out.add('shares');
  if (differ(left.price, right.price)) out.add('fill');
  if (differ(left.fee, right.fee)) out.add('fee');
  return out;
}

/** An IB assumed day has an order or "Nothing filled" ticked: its unticked orders then did not fill (D16). */
export function dayHasTick(g: ViewGroupWire, on: ReadonlySet<TickId>): boolean {
  if (g.assumed === null) return false;
  return on.has(tickId(g, NOTHING_KEY)) || assumedOrderTicked(g, on);
}

const BOOKS: ReadonlySet<OutcomeKey> = new Set<OutcomeKey>(['book', 'bookAsFilled', 'replace', 'replaceInPlace', 'applyChange', 'bookKeepBoth', 'nothingFilled']);
const DELETES: ReadonlySet<OutcomeKey> = new Set<OutcomeKey>(['delete', 'deleteOnly']);

/** The colour of an outcome: green books, red deletes, amber warns, grey leaves things as they are. */
export const outcomeTone = (key: OutcomeKey, amber: boolean): Tone => (amber ? 'warn' : BOOKS.has(key) ? 'pos' : DELETES.has(key) ? 'dng' : 'dim');

const sideOf = (groups: readonly ViewGroupWire[], key: string): ViewSideWire | null => {
  for (const g of groups) for (const { left, right } of g.lines) for (const s of [left, right]) if (s !== null && s.key === key) return s;
  return null;
};

/** D11: why a new row was not paired with its nearest fill. Null when a key is no longer shown. */
export function whyText(t: Translate, g: ViewGroupWire, why: PairWhyWire): string | null {
  const [left, nearest, crossLeft, crossRight] = [why.left, why.nearest, why.crosses.left, why.crosses.right].map((key) => sideOf([g], key));
  if (!left || !nearest || !crossLeft || !crossRight) return null;
  return t('pendingView.group.why', {
    price: priceText(left.price),
    nearest: priceText(nearest.price),
    pair: `${priceText(crossLeft.price)} / ${priceText(crossRight.price)}`,
  });
}

/**
 * D26: the name of the line a held key was refused with (`by`), looked for in the groups of the same run and day; null when it is not shown.
 */
export function heldByName(t: Translate, g: ViewGroupWire, siblings: readonly ViewGroupWire[], by: string | undefined): string | null {
  if (by === undefined) return null;
  const day = [g, ...siblings].filter((other) => other.runId === g.runId && other.day === g.day);
  if (by === NOTHING_KEY) return day.some((other) => other.assumed !== null) ? t('pendingView.ib.nothingFilled') : null;
  const side = sideOf(day, by);
  return side === null ? null : fillWords(t, side);
}
