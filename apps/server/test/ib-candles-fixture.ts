import type { IbOrder } from '@st/strategies/infinite-buying'
import type { IntradayBar } from '@st/market-data/intraday'
import { assumedKit } from './ib-assumed-fixture'
import type { makeFakes } from './http-fakes'

type Fakes = ReturnType<typeof makeFakes>
type Session = IntradayBar['session']

/** Epoch seconds of `hh:mm` New York time on `day`; `offset` is New York's hours behind UTC (5 in winter, 4 in summer). */
export const nyAt = (day: string, hhmm: string, offset = 5): number => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  return Date.parse(`${day}T00:00:00Z`) / 1000 + (h + offset) * 3600 + m * 60
}

/** The form the log table stores a moment in: 'YYYY-MM-DD HH:MM:SS' (UTC). */
export const stamp = (epochSeconds: number): string => new Date(epochSeconds * 1000).toISOString().slice(0, 19).replace('T', ' ')

/** What a test adds to an IB run of `f` besides the assumed-fills kit: a sent row written at a given moment, and stored 30-minute candles. */
export function candlesKit(f: Fakes, runId: number, ticker: string) {
  const kit = assumedKit(f, runId, ticker)
  /** A morning (or resend) row written at `hhmm` New York time on `day`. */
  const sentAt = async (day: string, hhmm: string, orders: readonly IbOrder[] | string, o: { kind?: 'morning' | 'resend'; cycleSeq?: number | null; offset?: number } = {}): Promise<number> => {
    const id = await kit.sent(day, orders, o)
    f.ib.logs.find((r) => r.id === id)!.createdAt = stamp(nyAt(day, hhmm, o.offset))
    return id
  }
  /** A stored 30-minute candle starting at `hhmm` New York time on `day`, with `high` as its high and `close` as its close (in the shares stored). */
  const candle = (day: string, hhmm: string, session: Session, high: bigint, offset = 5, close: bigint = high): void => {
    const startAt = nyAt(day, hhmm, offset)
    f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: day, session, open: high, high, low: close < high ? close : high, close, volume: 0n, ticker, barSize: '30m' })
  }
  return { ...kit, sentAt, candle }
}
