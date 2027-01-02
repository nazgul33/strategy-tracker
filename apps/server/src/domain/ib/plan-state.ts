import type { IbOrder } from '@st/strategies/infinite-buying'
import type { IbAssumedDayDto, IbPlanDto } from './day-log'
import type { IbSplitBlock, IbSplitBlockDto } from './split-block'
import type { IbAssumedDayView, IbAssumedRowView } from './assumed-views'
import type { IbPlanView } from './view'

type Stored = Omit<IbPlanDto, 'orders' | 'explain' | 'closePendingDay' | 'assumedDays'> & {
  assumedDays?: Omit<IbAssumedDayDto, 'book'>[]; cycleSeq?: number
}

const big = (v: string | null): bigint | null => (v === null ? null : BigInt(v))

const dayOf = ({ rows, close, high, ...d }: Omit<IbAssumedDayDto, 'book'>): IbAssumedDayView => ({
  ...d, close: big(close), high: big(high), book: [],
  rows: rows.map((r): IbAssumedRowView => ({ ...r, price: big(r.price), fillPrice: big(r.fillPrice) })),
})

const blockOf = (b: IbSplitBlockDto | null): IbSplitBlock | null =>
  b?.kind === 'jump' || b?.kind === 'price-old-terms' ? { ...b, lastClose: BigInt(b.lastClose), price: BigInt(b.price) } : b

// What every plan has written since the log began; a text without them is no state.
function isState(x: unknown): x is Stored {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false
  const s = x as Record<string, unknown>
  return typeof s.date === 'string' && typeof s.kind === 'string' && typeof s.shares === 'number' && typeof s.cashCents === 'number'
    && 'ref' in s && 'blocked' in s
}

/**
 * A stored plan state (`logRow`'s) read back as the plan, with the orders given; null when the text is not a state. The state keeps neither
 * the day not counted yet nor any day's `book`: they read as none. A field a state does not have yet reads as its neutral value.
 */
export function planOfState(stateJson: string, orders: readonly IbOrder[], explainJson: string): IbPlanView | null {
  try {
    const state: unknown = JSON.parse(stateJson)
    if (!isState(state)) return null
    const { cycleSeq: _cycle, avg, starPrice, lastClose, prevCloses, ref, assumedSplits, assumedDays, splitBlock, ...rest } = state
    return {
      ...rest,
      avg: big(avg), starPrice: big(starPrice), lastClose: big(lastClose), prevCloses: (prevCloses ?? []).map(BigInt),
      ref: ref === null ? null : { price: BigInt(ref.price), source: ref.source } as IbPlanView['ref'],
      assumedSplits: (assumedSplits ?? []).map((s) => ({ ...s, avgBefore: big(s.avgBefore), avg: big(s.avg) })),
      assumedDays: (assumedDays ?? []).map(dayOf), splitBlock: blockOf(splitBlock ?? null),
      early: rest.early ?? [], splitMismatches: rest.splitMismatches ?? [], takeProfitBooked: rest.takeProfitBooked ?? false,
      reverseOnPrice: rest.reverseOnPrice ?? false, warnings: rest.warnings ?? [],
      orders: orders.map((o) => ({ ...o, remarks: [...o.remarks] })), explain: JSON.parse(explainJson), closePendingDay: null,
    }
  } catch {
    return null
  }
}
