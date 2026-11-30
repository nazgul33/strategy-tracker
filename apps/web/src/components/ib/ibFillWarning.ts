// The warning of the fill dialog: booking a typed fill settles its day, and the day's assumed fills stop counting.
import type { IbFillDto } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { isoDate } from '../../format';

/** An unsettled day with sent orders: the number of assumed fills it counts, null while its close is not in. */
export interface IbWarnDay {
  date: string;
  assumedFills: number | null;
}

/** A take-profit fill replaces the assumption for the day's take-profit order only; any other fill settles its day. */
const settlesItsDay = (orderKind: string | null): boolean => orderKind !== 'take-profit';

/**
 * The warning for the date and order kind as chosen in the dialog, or null when nothing is lost: a take-profit fill, a
 * date that is not an unsettled day, a day that counts no assumed fill, or an edit of a fill that already settles its own
 * day (`stored`) with the date unchanged.
 */
export function fillSettleWarning(
  t: Translate,
  days: readonly IbWarnDay[],
  chosen: { filledOn: string; orderKind: string },
  stored?: Pick<IbFillDto, 'filledOn' | 'orderKind'>,
): string | null {
  if (!settlesItsDay(chosen.orderKind)) return null;
  if (stored !== undefined && settlesItsDay(stored.orderKind) && isoDate(stored.filledOn) === chosen.filledOn) return null;
  const day = days.find((d) => d.date === chosen.filledOn);
  if (day === undefined || day.assumedFills === 0) return null;
  const date = day.date;
  if (day.assumedFills === null) return t('ib.fill.settlesOpen', { date });
  return day.assumedFills === 1 ? t('ib.fill.settlesAssumedOne', { date }) : t('ib.fill.settlesAssumed', { date, n: day.assumedFills });
}
