// Pure text helpers of the assumed days of an IB run: the Pending tab, its banner and the pending page.
import type { IbAssumedDayDto, IbAssumedFlag, IbAssumedRowDto, IbSeenDto, IbSettleResultDto } from '../../api.ib.types';
import { ApiError } from '../../api';
import { isRefusal, type Translate } from '../../errortext';
import { isoDate, priceUsd } from '../../format';
import { seenParams } from './ibSeenText';

/** Refusals that mean what the page shows is out of date: it re-reads, and the worded error stays on screen. */
const STALE_REFUSALS = new Set(['ib-settle-with-later', 'ib-day-not-assumed']);

/** The page should re-read after this failure: it may have changed the books, or it says the page is stale. */
export const needsReread = (err: unknown): boolean => !isRefusal(err) || (err instanceof ApiError && STALE_REFUSALS.has(err.code));

/** A counted text and its form for one: `key` with `{n}`, `keyOne` when the count is 1. */
export const countText = (t: Translate, key: string, n: number): string => t(n === 1 ? `${key}One` : key, { n });

/** The day with its close and high; the close alone when no high is stored, the date alone when no close is. */
export function assumedDayHead(t: Translate, day: IbAssumedDayDto): string {
  const date = isoDate(day.date);
  if (day.close === null) return t('ib.assumed.dayHeadNoClose', { date });
  if (day.high === null) return t('ib.assumed.dayHeadNoHigh', { date, close: priceUsd(day.close) });
  return t('ib.assumed.dayHead', { date, close: priceUsd(day.close), high: priceUsd(day.high) });
}

/**
 * The words of a day's flag. A `no-close` day whose take-profit is assumed filled from a stored candle (`early`, an assumed early entry of
 * that day) says only that sale is assumed, with its half hour and session.
 */
export function assumedFlagText(t: Translate, flag: IbAssumedFlag, early?: { seen: IbSeenDto } | null): string {
  if (flag === 'no-close' && early?.seen.by === 'candle') return t('ib.assumed.flag.no-close-early', seenParams(t, early.seen));
  return t(`ib.assumed.flag.${flag}`);
}

/**
 * What is assumed for an order; a filled one with its shares and fill price. A filled take-profit seen in a stored candle says which half
 * hour and session, and, for the place after the close, that it was after the close; one seen in the day's high, a close fill and a row
 * of an older log (no `place`, no `seen`) keep the plain "filled". An uncertain order has one text: no stored price of the day reached it.
 */
export function assumedOutcomeText(
  t: Translate,
  row: Pick<IbAssumedRowDto, 'outcome' | 'shares' | 'fillPrice'> & Partial<Pick<IbAssumedRowDto, 'place' | 'seen'>>,
): string {
  const seen = row.seen ?? null;
  if (row.outcome === 'filled' && seen?.by === 'candle') {
    return t(row.place === 'after-close' ? 'ib.assumed.outcome.filledAfterClose' : 'ib.assumed.outcome.filledSeen', seenParams(t, seen));
  }
  return t(`ib.assumed.outcome.${row.outcome}`, { shares: row.shares, price: priceUsd(row.fillPrice) });
}

/**
 * What the stored prices say of an order of "Edit and book": a filled one is likely, a not-filled one unlikely, a not-placed or booked one has its outcome
 * text. An uncertain one is not known: the high reached it but not while it was live, the close is not stored yet, or no stored price of the day reached it
 * (when the day has a high; with none, nothing is known).
 */
export function assumedMarkText(t: Translate, row: Pick<IbAssumedRowDto, 'outcome'> & Partial<Pick<IbAssumedRowDto, 'highReached'>>, day: { high: string | null; closePending: boolean }): string {
  switch (row.outcome) {
    case 'filled':
      return t('ib.assumed.mark.likely');
    case 'not-filled':
      return t('ib.assumed.mark.unlikely');
    case 'uncertain':
      if (row.highReached === true) return t('ib.assumed.mark.unknownHighReached');
      if (day.closePending) return t('ib.assumed.mark.unknownNoClose');
      return t(day.high !== null ? 'ib.assumed.mark.unlikelyNoPrice' : 'ib.assumed.mark.unknown');
    default:
      return t(`ib.assumed.outcome.${row.outcome}`);
  }
}

/** A line of a day's table: an order, or a run of ladder rows that are not filled. */
export type AssumedTableLine = { row: IbAssumedRowDto } | { folded: number };

/** The rows in the order sent, each run of neighbouring ladder rows that are not filled folded into one line with its count. */
export function foldAssumedRows(rows: readonly IbAssumedRowDto[]): AssumedTableLine[] {
  const lines: AssumedTableLine[] = [];
  for (const row of rows) {
    const last = lines.at(-1);
    if (row.kind !== 'ladder' || row.outcome !== 'not-filled') lines.push({ row });
    else if (last !== undefined && 'folded' in last) last.folded += 1;
    else lines.push({ folded: 1 });
  }
  return lines;
}

/** The day "Filled as assumed" books through: the newest day without a flag, or null when there is none. */
export function assumedThrough(days: readonly IbAssumedDayDto[]): string | null {
  return days.reduce<string | null>((newest, d) => (d.flag === null && (newest === null || d.date > newest) ? d.date : newest), null);
}

function resultItem(t: Translate, day: { date: string; fills: number }): string {
  const date = isoDate(day.date);
  if (day.fills === 0) return t('ib.assumed.resultItemNone', { date });
  return day.fills === 1 ? t('ib.assumed.resultItemOne', { date }) : t('ib.assumed.resultItem', { date, n: day.fills });
}

/** What "Filled as assumed" did, one sentence a line: the days booked with their fill counts, then the days left to the owner. */
export function settleResultTexts(t: Translate, result: IbSettleResultDto): string[] {
  if (result.days.length === 0 && result.left.length === 0) return [t('ib.assumed.resultNothing')];
  const out: string[] = [];
  if (result.days.length > 0) out.push(t('ib.assumed.resultBooked', { list: result.days.map((d) => resultItem(t, d)).join(', ') }));
  if (result.left.length > 0) out.push(t('ib.assumed.resultLeft', { list: result.left.map((d) => isoDate(d.date)).join(', ') }));
  return out;
}
