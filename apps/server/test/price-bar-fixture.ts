import type { IntradayBar } from '@st/market-data/intraday'

// Shared by the price bar tests (real repository and fake).
// The i-th 30-minute candle of the regular session of a winter day (09:30 New York is 14:30 UTC).
export const startOf = (date: string, i = 0): number => Date.parse(`${date}T14:30:00Z`) / 1000 + i * 1800

export function candle(date: string, i: number, over: Partial<IntradayBar> = {}): IntradayBar {
  const startAt = startOf(date, i)
  return {
    startAt, endAt: startAt + 1800, tradeDate: date, session: 'regular',
    open: 200_000n, high: 210_000n, low: 190_000n, close: 200_000n, volume: 1_000n, ...over,
  }
}

export const PRICES = ['open', 'high', 'low', 'close'] as const
