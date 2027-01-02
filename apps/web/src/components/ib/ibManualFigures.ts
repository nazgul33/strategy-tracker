// The figures "Fix shares and price" fills in from a split ratio: the books before the split and a close with its terms.
import { averageAfterSplit, splitFigures, splitFiguresAtNewPrice } from '@st/core';

import type { IbBooksDto } from '../../api.ib.types';
import type { OpenSplitDto } from '../../api.splitpause.types';
import { centsToUsdText, priceInputValue } from '../../format';

/** A split as After : Before (`ratioNum` : `ratioDen`). */
export interface IbKnownRatio {
  after: number;
  before: number;
}

/** The books the split acts on (`avg` in myriadths, null with no shares) and a close, in the terms before the split or after it. */
export interface IbBooksBefore {
  shares: number;
  avg: string | null;
  close: { price: string; terms: 'old' | 'new' } | null;
}

export interface IbFigureTexts {
  shares: string;
  avg: string;
  cash: string;
}

/** The ratio from stored parts: both whole numbers of 1 or more, else none. */
export function knownRatio(after: number | null | undefined, before: number | null | undefined): IbKnownRatio | undefined {
  const whole = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1;
  return whole(after) && whole(before) ? { after, before } : undefined;
}

/** The ratio of an open split: the one known, else the one that fits its price jump. */
export function suggestedRatio(split: OpenSplitDto | null): IbKnownRatio | undefined {
  return knownRatio(split?.numerator ?? split?.seen?.ratioNum, split?.denominator ?? split?.seen?.ratioDen);
}

/** Books to compute from: none without shares or a price. */
export function booksBefore(shares: number, avg: string | null, close: IbBooksBefore['close']): IbBooksBefore | undefined {
  return shares > 0 && avg !== null ? { shares, avg, close } : undefined;
}

/** An open split's books: the run's own, and the price from before the split (the old terms). */
export function heldBooks(books: IbBooksDto | null | undefined, prevClose: string | null): IbBooksBefore | undefined {
  return books ? booksBefore(books.shares, books.avg, prevClose === null ? null : { price: prevClose, terms: 'old' }) : undefined;
}

/** A calendar split's books: the run's own, and the newest close, in the old terms when dated before the split day. */
export function expectedBooks(books: IbBooksDto | null | undefined, lastClose: { date: string; close: string } | null | undefined, splitOn: string): IbBooksBefore | undefined {
  const close = lastClose ? { price: lastClose.close, terms: lastClose.date < splitOn ? ('old' as const) : ('new' as const) } : null;
  return books ? booksBefore(books.shares, books.avg, close) : undefined;
}

/** The shares, the average price and the cash of the split `after : before`; no cash and no price (0 shares) read as empty. */
export function ibFigures(books: IbBooksBefore, after: number, before: number): IbFigureTexts {
  const base = { sharesBefore: books.shares, after, before };
  const close = books.close === null ? null : BigInt(books.close.price);
  const figures = books.close?.terms === 'new' ? splitFiguresAtNewPrice({ ...base, priceNew: close }) : splitFigures({ ...base, closeOld: close });
  const avg = books.avg === null || figures.sharesAfter === 0 ? '' : priceInputValue(averageAfterSplit(BigInt(books.avg), after, before).toString());
  return { shares: String(figures.sharesAfter), avg, cash: figures.cashInLieuCents === 0 ? '' : centsToUsdText(figures.cashInLieuCents) };
}
