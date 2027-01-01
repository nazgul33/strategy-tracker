import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { ibBooks, ibReplay, type IbMorning } from '@st/strategies/infinite-buying'
import { assumption, type IbAssumedFlag } from '../domain/ib/assumed'
import { assumedDayViews, assumedExplain, type IbAssumedDayView } from '../domain/ib/assumed-views'
import { nextCycleAt } from '../domain/ib/cycles'
import { filledOf } from '../domain/ib/day-filled'
import { logRow, wire } from '../domain/ib/day-log'
import { storedDayOf } from '../domain/ib/day-plan'
import { bookedSliceOf } from '../domain/ib/load'
import type { IbCycleRow, IbRefPriceRow } from '../domain/ib/repo-types'
import { assumedFillsOf } from '../domain/ib/settle'
import { sliceOf } from '../domain/ib/slice'
import { planView } from '../domain/ib/view'
import { dayBarsOf, NO_CANDLES, sentMoment, simReferencePrice } from './ib-sim-prices'
import { partsOf } from './ib-sim-parts'
import type { IbSimDayRecord, SimState } from './ib-sim-types'

export type { SimState } from './ib-sim-types'

const MAX_ROUNDS = 50

/**
 * The latest cycle and its morning of `d`, opening the next cycle as `ensureCycle` does while the replay finds the latest ended;
 * 'no-funds' when the reserve cannot fund one.
 */
export function cycleOn(s: SimState, d: ISODate): { cycle: IbCycleRow; morning: IbMorning } | 'no-funds' {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const cycle = s.cycles.at(-1)!
    const parts = partsOf(s, cycle, { through: 'before', d, plans: [], bars: [] })
    const morning = ibReplay({ ...sliceOf(parts, cycle), target: d })
    if (morning.kind !== 'cycle-ended') return { cycle, morning }
    const r = nextCycleAt(parts, cycle, morning.date)
    if (r.waiting) throw new Error(`ib sim: the end of cycle ${cycle.seq} rests on an assumption on ${d}`)
    if (r.next === null) return 'no-funds'
    s.cycles.push({ ...r.next, id: r.next.seq, createdAt: '' })
  }
  throw new Error(`ib sim: more than ${MAX_ROUNDS} cycles opened on ${d}`)
}

// The stored day leaves out `book`, as a log row does: it is read again from the day's stored plan, never stored.
const withoutBook = ({ book: _book, ...day }: IbAssumedDayView): Omit<IbAssumedDayView, 'book'> => day

/** One day: the plan, its stored day, the judgement by the day's close and candles, "Filled as assumed" (the fills pushed onto `s.fills`), the record. */
export function simDay(s: SimState, d: ISODate, at: { cycle: IbCycleRow; morning: IbMorning }): IbSimDayRecord {
  const { cycle, morning } = at
  const { run } = s
  const day = s.candles.get(d) ?? NO_CANDLES
  const refPrice = simReferencePrice(d, day)
  const storedRef: IbRefPriceRow | null = refPrice !== null
    ? { ticker: run.ticker, tradeDate: d, price: refPrice, source: 'premarket', pricedAt: null }
    : null
  const plan = planView({
    run, cycle, morning, storedRef, date: d, waiting: false, assumedSplits: [], assumedDays: [], notCountedYet: null, early: [], expectedSplit: null,
    splitBlock: null, splitMismatches: [], lastCloseStands: true,
  })
  const sentAt = sentMoment(d, day.size)
  const log = logRow('morning', run.id, cycle.seq, plan, sentAt)

  let view: IbAssumedDayView | undefined
  let flag: IbAssumedFlag | null = null
  if (plan.blocked === null) {
    const price = storedRef === null ? null : { price: storedRef.price, source: storedRef.source, at: null, candle: null }
    const stored = storedDayOf(d, cycle.seq, plan.orders, sentAt, price)
    const a = assumption(partsOf(s, cycle, { through: 'on', d, plans: [stored], bars: dayBarsOf(day.bars) }), cycle)
    const judged = a.days.find((x) => x.date === d)
    if (judged === undefined) flag = 'no-close'
    else {
      flag = judged.flag
      if (flag === null) for (const f of assumedFillsOf(run.id, [judged])) s.fills.push({ ...f, id: s.nextFillId++, createdAt: '' })
    }
    view = assumedDayViews(a, nextTradingDay(d)).find((v) => v.date === d)
  }

  const slice = bookedSliceOf(partsOf(s, cycle, { through: 'on', d, plans: [], bars: [] }), cycle)
  const books = ibBooks(slice.cycle, slice.fills, slice.corrections)
  return {
    date: d, cycleSeq: cycle.seq, kind: plan.kind, reverseDay: plan.reverseDay, t: plan.t,
    refPrice: plan.ref?.price ?? null, refSource: plan.ref === null ? null : plan.ref.source === 'premarket' ? 'premarket' : 'last-close',
    candles: day.size, close: s.closes.find((c) => c.date === d)?.close ?? null, filled: filledOf(view),
    shares: books.shares, avg: books.shares > 0 ? books.avg : null, cashCents: books.cashCents, flag,
    stateJson: log.stateJson, ordersJson: log.ordersJson, explainJson: log.explainJson,
    assumedJson: view === undefined ? null : wire(withoutBook(view)), assumedExplainJson: wire(view === undefined ? [] : assumedExplain([view])),
  }
}
