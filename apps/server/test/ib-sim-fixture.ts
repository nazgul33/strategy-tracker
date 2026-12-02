import { addDays, isTradingDay, nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import type { OHLCBar } from '@st/market-data'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import type { SimBar } from '../src/domain/repo-types'
import { nyInstant } from '../src/sim/ib-sim-prices'

export const COST_PPM = 700

export const simSettings = (over: Partial<IbSettings> = {}): IbSettings =>
  ({ ...defaultIbSettings('SIMQ', 100_000), splits: 20, takeProfitPpm: 100_000, volatilityPpm: 100_000, ...over })

export const bar = (date: ISODate, close: bigint, high: bigint = close): OHLCBar => ({ date, open: close, high, low: close, close })

/** One bar per trading day of the 20 calendar days before `firstDay`. */
export function lead(firstDay: ISODate, close: bigint): OHLCBar[] {
  const out: OHLCBar[] = []
  for (let n = 20; n >= 1; n--) {
    const d = addDays(firstDay, -n)
    if (isTradingDay(d)) out.push(bar(d, close))
  }
  return out
}

type Session = SimBar['session']
interface CandleShape { open?: bigint; high: bigint; close: bigint }

const candle = (size: SimBar['size'], date: ISODate, hhmm: string, session: Session, o: CandleShape): SimBar =>
  ({ size, startAt: nyInstant(date, hhmm), tradeDate: date, session, open: o.open ?? o.close, high: o.high, close: o.close })

export const c30 = (date: ISODate, hhmm: string, session: Session, o: CandleShape): SimBar => candle('30m', date, hhmm, session, o)
export const c1h = (date: ISODate, hhmm: string, session: Session, o: CandleShape): SimBar => candle('1h', date, hhmm, session, o)

/** The next `n` trading days after `from`. */
export function days(from: ISODate, n: number): ISODate[] {
  const out: ISODate[] = []
  let d = from
  for (let i = 0; i < n; i++) {
    d = nextTradingDay(d)
    out.push(d)
  }
  return out
}
