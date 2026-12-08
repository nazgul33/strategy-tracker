// The warnings of the fill dialog: booking a typed fill settles its day (and the day's assumed fills stop counting), a take-profit typed
// for an order another filled order answers, and a fill whose edit puts the day it alone settles back on assumed fills.
import type { IbAssumedDayDto, IbEarlyDto, IbFillDto, IbOrderDto } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { isoDate, priceToMyriadths } from '../../format';
import { ungroupUsd } from '../../usd';
import { orderLineText } from './ibPendingRowText';

/** An unsettled day with sent orders: the number of assumed fills it counts, null while its close is not in. */
export interface IbWarnDay {
  date: string;
  assumedFills: number | null;
}

/** A take-profit fill replaces the assumption for the day's take-profit order only; any other fill settles its day. */
const settlesItsDay = (orderKind: string | null): boolean => orderKind !== 'take-profit';

/** The day of `date` a fill that settles its day would take something from: an unsettled day with sent orders that counts assumed fills or whose close is not in. Null when nothing is lost. */
export const warnDayOf = (days: readonly IbWarnDay[], date: string): IbWarnDay | null => {
  const day = days.find((d) => d.date === date);
  return day === undefined || day.assumedFills === 0 ? null : day;
};

/**
 * The warning for the date and order kind as chosen in the dialog, or null when nothing is lost: a take-profit fill, a
 * date that is not an unsettled day, a day that counts no assumed fill, or an edit of a fill that already settles its own
 * day (`stored`) with the date unchanged. A day whose take-profit is assumed early (`early`, `why: 'assumed'`) adds that this
 * assumed take-profit no longer counts.
 */
export function fillSettleWarning(
  t: Translate,
  days: readonly IbWarnDay[],
  chosen: { filledOn: string; orderKind: string },
  stored?: Pick<IbFillDto, 'filledOn' | 'orderKind'>,
  early: readonly IbEarlyDto[] = [],
): string | null {
  if (!settlesItsDay(chosen.orderKind)) return null;
  if (stored !== undefined && settlesItsDay(stored.orderKind) && isoDate(stored.filledOn) === chosen.filledOn) return null;
  const sentences: string[] = [];
  const day = warnDayOf(days, chosen.filledOn);
  if (day !== null) {
    const date = day.date;
    if (day.assumedFills === null) sentences.push(t('ib.fill.settlesOpen', { date }));
    else sentences.push(day.assumedFills === 1 ? t('ib.fill.settlesAssumedOne', { date }) : t('ib.fill.settlesAssumed', { date, n: day.assumedFills }));
  }
  if (early.some((e) => e.date === chosen.filledOn && e.why === 'assumed')) sentences.push(t('ib.fill.settlesEarly'));
  return sentences.length === 0 ? null : sentences.join(' ');
}

const isTakeProfit = (kind: string): boolean => kind === 'take-profit';

/**
 * Decision 5: the stored fill alone settles its day (`settled`: the days that would be assumed but for their booked fills) and the edit takes it
 * away from that day: a delete, a new date, or the kind changed to take-profit (a take-profit fill settles nothing). Null otherwise.
 */
export function fillUnsettleWarning(
  t: Translate,
  settled: readonly { date: string; fillIds: number[] }[],
  fill: Pick<IbFillDto, 'id' | 'filledOn' | 'orderKind'>,
  chosen: { filledOn: string; orderKind: string } | 'delete',
): string | null {
  const date = isoDate(fill.filledOn);
  const day = settled.find((d) => d.date === date);
  if (day === undefined || day.fillIds.length !== 1 || day.fillIds[0] !== fill.id) return null;
  const leaves = chosen === 'delete' || chosen.filledOn !== date || isTakeProfit(chosen.orderKind);
  return leaves ? t('ib.fill.unsettles', { date }) : null;
}

function orderDayWarning(
  t: Translate,
  day: { date: string; orders: readonly IbOrderDto[] } | undefined,
  chosen: { filledOn: string; shares: number; price: string },
): string | null {
  if (day === undefined || day.orders.some((o) => isTakeProfit(o.kind) && o.shares === chosen.shares)) return null;
  const others = day.orders.filter((o) => o.side === 'sell' && !isTakeProfit(o.kind) && o.shares === chosen.shares);
  if (others.length === 0) return null;
  const typed = priceToMyriadths(ungroupUsd(chosen.price));
  const named = (typed !== null && others.find((o) => o.price === typed)) || others[0]!;
  return t('ib.fill.takeProfitOtherOrderDay', { date: day.date, order: orderLineText(t, named), shares: chosen.shares });
}

/**
 * Decision 2: a take-profit sell typed on an unflagged assumed day whose take-profit order is not assumed filled for those shares, while another
 * sell order of that day is assumed filled for them: the fill probably answers that order, and as a take-profit it would be counted next to it.
 * `price` is the typed text; the order named among several is the one whose fill price or price equals it, else the first sent.
 * A date that is no assumed day but has orders (`orderDays`: the order day and the day not counted yet) warns before the day is counted: a sell
 * order of that day that is not a take-profit has the typed shares, and the day's take-profit order has other shares or was not sent.
 */
export function takeProfitOtherWarning(
  t: Translate,
  days: readonly IbAssumedDayDto[],
  chosen: { side: string; orderKind: string; filledOn: string; shares: number; price: string },
  orderDays?: readonly { date: string; orders: readonly IbOrderDto[] }[],
): string | null {
  if (chosen.side !== 'sell' || !isTakeProfit(chosen.orderKind)) return null;
  const day = days.find((d) => d.date === chosen.filledOn);
  if (day === undefined) return orderDayWarning(t, orderDays?.find((d) => d.date === chosen.filledOn), chosen);
  if (day.flag !== null) return null;
  const filledFor = (row: IbAssumedDayDto['rows'][number]) => row.outcome === 'filled' && row.shares === chosen.shares;
  if (day.rows.some((row) => isTakeProfit(row.kind) && filledFor(row))) return null;
  const others = day.rows.filter((row) => row.side === 'sell' && !isTakeProfit(row.kind) && filledFor(row));
  if (others.length === 0) return null;
  const typed = priceToMyriadths(ungroupUsd(chosen.price));
  const named = (typed !== null && others.find((row) => row.fillPrice === typed || row.price === typed)) || others[0]!;
  return t('ib.fill.takeProfitOther', { date: day.date, order: orderLineText(t, named), shares: chosen.shares });
}
