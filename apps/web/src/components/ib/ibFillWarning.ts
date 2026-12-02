// The warning of the fill dialog: booking a typed fill settles its day, and the day's assumed fills stop counting.
import type { IbEarlyDto, IbFillDto } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { isoDate } from '../../format';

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
