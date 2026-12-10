import { addDays, type ISODate } from '@st/calendar'
import { within } from '../market/price-bar-terms'
import type { PriceSplitRow } from './repo-types'
import { tradingDaysBetween } from './split-calendar'
import { REACH_CALENDAR_DAYS, REACH_TRADING_DAYS, WITHIN_PPM } from './split-decisions'

/**
 * The provider's split that explains a hold and adjusted the days it kept, the oldest such row, null when none does. A row does when it
 * is dated one to five trading days after the day the hold kept, its ratio fits the hold's factor as a split the provider applied
 * before reporting it (`factorPpm * numerator` within 2% of `denominator * 1,000,000`: the `calendar` fit of `holdExplanation`; the
 * inverse ratio is a `lagging` hold and never fits), it was recorded strictly after the hold began (a row with no recorded time does not
 * count) and no "Start again" fell on its day or after (`adjustBarsBefore` adjusts nothing then). Null for a hold with no kept day or factor.
 */
export function adjustedHoldSplit(
  hold: { at: number; factorPpm: number | null; through: ISODate | null },
  restartedOn: ISODate | null,
  splits: readonly PriceSplitRow[],
): PriceSplitRow | null {
  const { factorPpm, through } = hold
  if (factorPpm === null || factorPpm <= 0 || through === null) return null
  const f = BigInt(factorPpm)
  const fits = (s: PriceSplitRow): boolean => {
    // five trading days are at most 14 calendar days: a split further off is not walked
    if (s.effectiveOn <= through || s.effectiveOn > addDays(through, REACH_CALENDAR_DAYS)) return false
    const reach = tradingDaysBetween(through, s.effectiveOn)
    return reach >= 1 && reach <= REACH_TRADING_DAYS
      && within(f * BigInt(s.numerator), BigInt(s.denominator) * 1_000_000n, WITHIN_PPM)
      && s.recordedAtMs !== undefined && s.recordedAtMs > hold.at
      && (restartedOn === null || restartedOn < s.effectiveOn)
  }
  return [...splits].filter((s) => s.source === 'provider').sort((a, b) => (a.effectiveOn < b.effectiveOn ? -1 : a.effectiveOn > b.effectiveOn ? 1 : 0)).find(fits) ?? null
}
