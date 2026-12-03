// The words of a simulation's result: the result as a percent of the pool, what filled on a day, and a 1-hour day's reference.
import type { IbSimDayDetailDto, IbSimDayDto } from '../../../api.ib.sim.types';
import type { Translate } from '../../../errortext';
import { assumedFlagText } from '../ibAssumedText';
import { seenParams } from '../ibSeenText';

export { percentText as simPercentText } from '../cycles/cycleText';

/** A day's short "what filled": a take-profit before the close, buys, sells at the close, a take-profit after the close, or nothing. */
export function simFilledText(t: Translate, day: Pick<IbSimDayDto, 'filled' | 'flag'>): string {
  if (day.flag === 'no-close') return t('ib.sim.filled.noClose');
  if (day.flag !== null) return assumedFlagText(t, day.flag);
  const { bought, sold, takeProfit: tp } = day.filled;
  const parts: string[] = [];
  const after = tp !== null && tp.outcome === 'filled' && tp.place === 'after-close';
  if (tp !== null && tp.outcome === 'filled' && !after) {
    if (tp.seen === null) parts.push(t('ib.sim.filled.tp', { n: tp.shares }));
    else if (tp.seen.by === 'day-high') parts.push(t('ib.sim.filled.tpHigh', { n: tp.shares }));
    else parts.push(t('ib.sim.filled.tpSeen', { ...seenParams(t, tp.seen), n: tp.shares }));
  }
  if (bought > 0) parts.push(t('ib.sim.filled.bought', { n: bought }));
  if (sold > 0) parts.push(t('ib.sim.filled.sold', { n: sold }));
  if (tp !== null && tp.outcome === 'filled' && after) {
    parts.push(
      tp.seen?.by === 'candle'
        ? t('ib.sim.filled.tpAfter', { ...seenParams(t, tp.seen), n: tp.shares })
        : t('ib.sim.filled.tp', { n: tp.shares }),
    );
  }
  if (tp !== null && tp.outcome === 'uncertain') parts.push(t('ib.sim.filled.tpNotReached'));
  return parts.length === 0 ? t('ib.sim.filled.nothing') : parts.join(' · ');
}

/**
 * A 1-hour day's detail with its pre-market reference worded as the 04:00 open of the hour: the state's reference source and the
 * reference step's source become `premarket-1h`. A last-close reference stays as it is; the input is not changed.
 */
export function simDayShown(d: IbSimDayDetailDto): IbSimDayDetailDto {
  if (d.candles !== '1h') return d;
  const ref = d.state.ref;
  return {
    ...d,
    state: ref === null || ref.source !== 'premarket' ? d.state : { ...d.state, ref: { ...ref, source: 'premarket-1h' } },
    explain: d.explain.map((step) =>
      step.code === 'ref' && step.params.source === 'premarket' ? { ...step, params: { ...step.params, source: 'premarket-1h' } } : step,
    ),
  };
}

export { TONE_CLASS as SIM_TONE_CLASS } from '../cycles/cycleText';
