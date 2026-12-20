// Words of the cycle-end refusals of the IB routes: the blocked refusal with a line per day, and the days the warning lists.
import { ApiError } from '../../api';
import type { IbCycleEndBookDto, IbCycleEndBlockedDto, IbCycleEndDto } from '../../api.ib.types';
import { errorText, type Translate } from '../../errortext';
import { isoDate, priceUsd } from '../../format';
import { rowKindText } from './ibText';
import { splitErrText } from './splitErrText';

const WHY_KEY: Record<IbCycleEndBlockedDto['days'][number]['why'], string> = {
  flagged: 'ib.cycleEnd.why.flagged',
  'wait-close': 'ib.cycleEnd.why.waitClose',
  'sale-before-close': 'ib.cycleEnd.why.saleBeforeClose',
  'rows-waiting': 'ib.cycleEnd.why.rowsWaiting',
};

/** The body of a 409 `ib-cycle-ends`, read defensively: a field that is missing or of another shape reads as empty. */
export function cycleEndOf(body: Record<string, unknown>): IbCycleEndDto {
  return {
    endsOn: typeof body.endsOn === 'string' ? body.endsOn : '',
    seq: typeof body.seq === 'number' ? body.seq : 0,
    book: Array.isArray(body.book) ? (body.book as IbCycleEndBookDto[]) : [],
    token: typeof body.token === 'string' ? body.token : '',
    leaves: Array.isArray(body.leaves) ? body.leaves.filter((d): d is string => typeof d === 'string') : [],
    ...(Array.isArray(body.later) && body.later.length > 0 ? { later: body.later.filter((id): id is number => typeof id === 'number') } : {}),
  };
}

/** One day of the warning: its date and its assumed fills, or "nothing filled". */
export function cycleEndDayText(t: Translate, day: IbCycleEndBookDto): string {
  const date = isoDate(day.date);
  if (day.fills.length === 0) return t('ib.cycleEnd.bookDayNone', { date });
  const fills = day.fills
    .map((f) =>
      t('ib.cycleEnd.fill', {
        side: t(f.side === 'buy' ? 'orderSideBuy' : 'orderSideSell'),
        shares: f.shares,
        price: priceUsd(f.price),
        kind: rowKindText(t, f.kind),
      }),
    )
    .join(', ');
  return t('ib.cycleEnd.bookDay', { date, fills });
}

/** One line per day that blocks a cycle end; a reason this version does not know is the date alone. */
export function cycleEndBlockedLines(t: Translate, days: readonly { date: string; why: string }[]): string[] {
  const keys: Record<string, string> = WHY_KEY;
  return days.map((d) => (Object.hasOwn(keys, d.why) ? t(keys[d.why]!, { date: isoDate(d.date) }) : isoDate(d.date)));
}

/** For an ApiError 'ib-cycle-end-blocked': the refusal's own line, then one line per day that cannot be booked yet. Null for any other error. */
export function cycleEndBlockedText(err: unknown, t: Translate): string | null {
  if (!(err instanceof ApiError) || err.code !== 'ib-cycle-end-blocked') return null;
  const days = Array.isArray(err.body.days) ? (err.body.days as IbCycleEndBlockedDto['days']) : [];
  return [t('ibErr.ib-cycle-end-blocked'), ...cycleEndBlockedLines(t, days)].join('\n');
}

/** For an ApiError 'ib-rebook-ends-next-cycle': the refusal's text with the morning the next cycle would end on. Null for any other error. */
export function rebookEndsNextText(err: unknown, t: Translate): string | null {
  if (!(err instanceof ApiError) || err.code !== 'ib-rebook-ends-next-cycle') return null;
  return t('ibErr.ib-rebook-ends-next-cycle', { date: typeof err.body.endsOn === 'string' ? isoDate(err.body.endsOn) : '—' });
}

/** The error place's text of a failed IB write: the blocked refusal with its days, the refused rebook with its date, a split refusal with its runs, else the worded code. */
export const ibWriteErrorText = (err: unknown, t: Translate): string =>
  cycleEndBlockedText(err, t) ?? rebookEndsNextText(err, t) ?? splitErrText(err, t) ?? errorText(err, t, 'ibErr');
