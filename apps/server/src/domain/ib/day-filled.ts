import type { IbAssumedDayView, IbSeenView } from './assumed-views'

export type IbDayTakeProfit =
  | { outcome: 'filled'; shares: number; place: 'before-close' | 'after-close'; seen: IbSeenView | null }
  | { outcome: 'uncertain' }
/** `bought`: shares of the filled buy rows; `sold`: shares of the filled sell rows other than the limit take-profit; `takeProfit`: the limit take-profit row (null: none that day, or not placed). */
export interface IbDayFilled { bought: number; sold: number; takeProfit: IbDayTakeProfit | null }

const NOTHING: IbDayFilled = { bought: 0, sold: 0, takeProfit: null }

/** What a day's filled rows come to, in the three figures the day list shows. A flagged day has none. */
export function filledOf(view: IbAssumedDayView | undefined): IbDayFilled {
  if (view === undefined || view.flag !== null) return NOTHING
  const filled = view.rows.filter((r) => r.outcome === 'filled')
  const isTakeProfit = (r: { kind: string; type: string }): boolean => r.kind === 'take-profit' && r.type === 'limit'
  const row = view.rows.find(isTakeProfit)
  let takeProfit: IbDayFilled['takeProfit'] = null
  if (row?.outcome === 'filled') {
    if (row.place !== 'before-close' && row.place !== 'after-close') throw new Error(`ib sim: a filled limit take-profit has the place ${row.place}`)
    takeProfit = { outcome: 'filled', shares: row.shares, place: row.place, seen: row.seen }
  } else if (row?.outcome === 'uncertain') takeProfit = { outcome: 'uncertain' }
  const shares = (side: 'buy' | 'sell'): number => filled.filter((r) => r.side === side && !isTakeProfit(r)).reduce((n, r) => n + r.shares, 0)
  return { bought: shares('buy'), sold: shares('sell'), takeProfit }
}
