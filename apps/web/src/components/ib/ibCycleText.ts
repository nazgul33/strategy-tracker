// The words of a run's cycle view: what was sent on a day and what filled on it.
import type { IbRunDayDto } from '../../api.ib.cycles.types';
import type { Translate } from '../../errortext';
import { nyClock } from '../../format';
import { assumedFlagText } from './ibAssumedText';
import { logKindText } from './ibEntryText';
import { seenParams } from './ibSeenText';
import { simFilledText } from './sim/ibSimText';

/** The Sent column: the times the day's parts were fixed, each once, and the word for a cancelled day; a day with no part says what its head row was. */
export function runSentText(t: Translate, day: Pick<IbRunDayDto, 'sent' | 'headKind' | 'cancelled'>): string {
  if (day.sent.length === 0) return day.headKind === null ? '—' : logKindText(t, day.headKind);
  const times = [...new Set(day.sent.map((s) => nyClock(s.at)))];
  return [...times, ...(day.cancelled ? [t('ib.cycles.sent.cancelled')] : [])].join(' · ');
}

/**
 * The Filled column: booked fills, then what is assumed, an early take-profit and the day whose close is not counted yet. Where none of those
 * says anything, a cancelled day reads "no fill booked" (an order may have filled before the cancel, which only a booked fill tells), the order
 * day with orders out "orders out" and any other day with a stored part "nothing filled".
 */
export function runFilledText(t: Translate, day: Pick<IbRunDayDto, 'filled' | 'sent' | 'cancelled'>): string {
  const { booked, assumed, flag, early, notCountedYet, orderDay } = day.filled;
  if (flag !== null) return assumedFlagText(t, flag, early);
  const parts: string[] = [];
  if (booked !== null) {
    const what = [
      booked.bought > 0 ? t('ib.sim.filled.bought', { n: booked.bought }) : null,
      booked.sold > 0 ? t('ib.cycles.filled.sold', { n: booked.sold }) : null,
    ].filter((x): x is string => x !== null);
    if (what.length > 0) parts.push(t('ib.cycles.filled.booked', { what: what.join(' · ') }));
  }
  if (assumed !== null && (assumed.bought > 0 || assumed.sold > 0 || assumed.takeProfit !== null)) parts.push(t('ib.cycles.filled.assumed', { what: simFilledText(t, { filled: assumed, flag: null }) }));
  if (early !== null) {
    parts.push(
      early.seen.by === 'candle'
        ? t('ib.cycles.filled.early', { n: early.shares, ...seenParams(t, early.seen) })
        : t('ib.sim.filled.tpHigh', { n: early.shares }),
    );
  }
  if (notCountedYet) parts.push(t('ib.cycles.filled.notCountedYet'));
  if (parts.length > 0) return parts.join(' · ');
  if (day.cancelled) return t('ib.cycles.filled.cancelledNone');
  if (day.sent.length === 0) return '—';
  return orderDay ? t('ib.cycles.filled.ordersOut') : t('ib.sim.filled.nothing');
}
