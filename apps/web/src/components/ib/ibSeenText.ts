// The words of where a take-profit's price was seen: the half hour of a stored candle (New York time) and its session. Used by the Orders
// tab, the Pending tab, an assumed day's rows and the explanation steps.
import type { IbEarlyDto, IbPlanDto, IbSessionDto } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { isoDate, nyClock, priceUsd } from '../../format';

export const sessionText = (t: Translate, session: IbSessionDto): string => t(`ib.session.${session}`);

/** The `{time}` and `{session}` of the texts: the candle's start as HH:MM New York time, and its session in words. */
export const seenParams = (t: Translate, seen: { at: string; session: IbSessionDto }): { time: string; session: string } => ({
  time: nyClock(seen.at),
  session: sessionText(t, seen.session),
});

/**
 * The early day dated the plan's day: the one whose take-profit order the Orders tab marks. An older logged plan has no `early`.
 */
export const earlyOnPlanDay = (plan: Pick<IbPlanDto, 'date'> & { early?: readonly IbEarlyDto[] }): IbEarlyDto | null =>
  (plan.early ?? []).find((e) => e.date === plan.date) ?? null;

/**
 * The Orders tab's line for an early day: where the price was reached and whether it is assumed filled, null for a booked take-profit
 * (the booked fill stands). `named` puts the order in front, for a line that does not stand under the order's own row.
 */
export function earlyNote(t: Translate, early: IbEarlyDto, named = false): string | null {
  if (early.why === 'booked') return null;
  const note = t(`ib.early.${early.why}`, seenParams(t, early.seen));
  if (!named) return note;
  const { shares, price } = early.order;
  return `${t('ib.early.order', { shares, price: price === null ? t('ib.priceMoc') : priceUsd(price) })} ${note}`;
}

/** The Pending tab's line for an early day whose take-profit is assumed filled. */
export const earlyPendingText = (t: Translate, early: IbEarlyDto): string =>
  t('ib.early.pending', { date: isoDate(early.date), ...seenParams(t, early.seen) });

/** The "close not stored yet" line, null when there is no such day; it also says so when the day's take-profit is assumed filled already. */
export function notCountedYetText(t: Translate, plan: Pick<IbPlanDto, 'notCountedYet'> & { early?: readonly IbEarlyDto[] }): string | null {
  const day = plan.notCountedYet;
  if (day === null) return null;
  const assumed = (plan.early ?? []).some((e) => e.date === day && e.why === 'assumed');
  return t(assumed ? 'ib.assumed.notCountedYetEarly' : 'ib.assumed.notCountedYet', { date: isoDate(day) });
}
