import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibBooks, ibReplay, type IbMorning } from '@st/strategies/infinite-buying'
import { assumption, type IbAssumedFlag } from '../domain/ib/assumed'
import { assumedDayViews, assumedExplain, type IbAssumedDayView } from '../domain/ib/assumed-views'
import { nextCycleAt } from '../domain/ib/cycles'
import { logRow, wire } from '../domain/ib/day-log'
import { bookedSliceOf, type IbSentOrders } from '../domain/ib/load'
import type { IbCycleRow, IbRefPriceRow } from '../domain/ib/repo-types'
import { assumedFillsOf } from '../domain/ib/settle'
import { sliceOf } from '../domain/ib/slice'
import { planView } from '../domain/ib/view'
import { dayBarsOf, NO_CANDLES, sentMoment, simReferencePrice } from './ib-sim-prices'
import { partsOf } from './ib-sim-parts'
import type { IbSimDayRecord, IbSimFilled, SimState } from './ib-sim-types'

export type { SimState } from './ib-sim-types'

const MAX_ROUNDS = 50

const NOTHING: IbSimFilled = { bought: 0, sold: 0, takeProfit: null }

/** What a day's filled rows come to, in the three figures the day list shows. A flagged day has none. */
export function filledOf(view: IbAssumedDayView | undefined): IbSimFilled {
  if (view === undefined || view.flag !== null) return NOTHING
  const filled = view.rows.filter((r) => r.outcome === 'filled')
  const isTakeProfit = (r: { kind: string; type: string }): boolean => r.kind === 'take-profit' && r.type === 'limit'
  const row = view.rows.find(isTakeProfit)
  let takeProfit: IbSimFilled['takeProfit'] = null
  if (row?.outcome === 'filled') {
    if (row.place !== 'before-close' && row.place !== 'after-close') throw new Error(`ib sim: a filled limit take-profit has the place ${row.place}`)
    takeProfit = { outcome: 'filled', shares: row.shares, place: row.place, seen: row.seen }
  } else if (row?.outcome === 'uncertain') takeProfit = { outcome: 'uncertain' }
  const shares = (side: 'buy' | 'sell'): number => filled.filter((r) => r.side === side && !isTakeProfit(r)).reduce((n, r) => n + r.shares, 0)
  return { bought: shares('buy'), sold: shares('sell'), takeProfit }
}

/**
 * The latest cycle and its morning of `d`, opening the next cycle as `ensureCycle` does while the replay finds the latest ended;
 * 'no-funds' when the reserve cannot fund one.
 */
export function cycleOn(s: SimState, d: ISODate): { cycle: IbCycleRow; morning: IbMorning } | 'no-funds' {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const cycle = s.cycles.at(-1)!
    const parts = partsOf(s, cycle, { through: 'before', d, sent: [], bars: [] })
    const morning = ibReplay({ ...sliceOf(parts, cycle), target: d })
    if (morning.kind !== 'cycle-ended') return { cycle, morning }
    const r = nextCycleAt(parts, cycle, morning.date)
    if (r.waiting) throw new Error(`ib sim: the end of cycle ${cycle.seq} rests on an assumption on ${d}`)
    if (r.next === null) return 'no-funds'
    s.cycles.push({ ...r.next, id: r.next.seq, createdAt: '' })
  }
  throw new Error(`ib sim: more than ${MAX_ROUNDS} cycles opened on ${d}`)
}

/** One day: the plan, its sent row, the judgement by the day's close and candles, "Filled as assumed" (the fills pushed onto `s.fills`), the record. */
export function simDay(s: SimState, d: ISODate, at: { cycle: IbCycleRow; morning: IbMorning }): IbSimDayRecord {
  const { cycle, morning } = at
  const { run } = s
  const day = s.candles.get(d) ?? NO_CANDLES
  const refPrice = simReferencePrice(d, day)
  const storedRef: IbRefPriceRow | null = refPrice !== null
    ? { ticker: run.ticker, tradeDate: d, price: refPrice, source: 'premarket' }
    : morning.lastClose !== null ? { ticker: run.ticker, tradeDate: d, price: morning.lastClose, source: 'last-close' } : null
  const plan = planView({
    run, cycle, morning, storedRef, date: d, waiting: false, assumedSplits: [], assumedDays: [], notCountedYet: null, early: [], expectedSplit: null,
  })
  const sentAt = sentMoment(d, day.size)
  const log = logRow('morning', run.id, cycle.seq, plan, sentAt)

  let view: IbAssumedDayView | undefined
  let flag: IbAssumedFlag | null = null
  if (plan.blocked === null) {
    const sent: IbSentOrders = {
      tradeDate: d, cycleSeq: cycle.seq, orders: plan.orders, rows: [{ id: s.nextSentId++, sentAt, cycleSeq: cycle.seq, orders: plan.orders }],
    }
    const a = assumption(partsOf(s, cycle, { through: 'on', d, sent: [sent], bars: dayBarsOf(day.bars) }), cycle)
    const judged = a.days.find((x) => x.date === d)
    if (judged === undefined) flag = 'no-close'
    else {
      flag = judged.flag
      if (flag === null) for (const f of assumedFillsOf(run.id, [judged])) s.fills.push({ ...f, id: s.nextFillId++, createdAt: '' })
    }
    view = assumedDayViews(a, nextTradingDay(d)).find((v) => v.date === d)
  }

  const slice = bookedSliceOf(partsOf(s, cycle, { through: 'on', d, sent: [], bars: [] }), cycle)
  const books = ibBooks(slice.cycle, slice.fills, slice.corrections)
  return {
    date: d, cycleSeq: cycle.seq, kind: plan.kind, reverseDay: plan.reverseDay, t: plan.t,
    refPrice: plan.ref?.price ?? null, refSource: plan.ref === null ? null : plan.ref.source === 'premarket' ? 'premarket' : 'last-close',
    candles: day.size, close: s.closes.find((c) => c.date === d)?.close ?? null, filled: filledOf(view),
    shares: books.shares, avg: books.shares > 0 ? books.avg : null, cashCents: books.cashCents, flag,
    stateJson: log.stateJson, ordersJson: log.ordersJson, explainJson: log.explainJson,
    assumedJson: view === undefined ? null : wire(view), assumedExplainJson: wire(view === undefined ? [] : assumedExplain([view])),
  }
}
