import { IB_ENGINE_VERSION, type IbExplainStep, type IbOrder } from '@st/strategies/infinite-buying'
import type { IbOrdersView } from '@st/telegram/ib'
import type { IbCycleRow, IbDayLogRow, IbLogKind, IbRunRow, NewIbDayLog } from './repo-types'
import type { IbAssumedSplitView } from './split-views'
import type { IbPlanView } from './view'

export interface IbOrderDto { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: string | null; shares: number; remarks: string[] }
export type IbAssumedSplitDto = Omit<IbAssumedSplitView, 'avgBefore' | 'avg'> & { avgBefore: string | null; avg: string | null }
export type IbPlanDto = Omit<IbPlanView, 'avg' | 'starPrice' | 'ref' | 'lastClose' | 'prevCloses' | 'orders' | 'assumedSplits'> & {
  avg: string | null; starPrice: string | null; ref: { price: string; source: string } | null; lastClose: string | null; prevCloses: string[]; orders: IbOrderDto[]
  assumedSplits: IbAssumedSplitDto[]
}
export interface IbLogDto {
  id: number; tradeDate: string; kind: IbLogKind; createdAt: string; engineVersion: number; state: object; orders: IbOrderDto[]; explain: IbExplainStep[]
}

// Prices are bigints; the wire form writes them as decimal strings.
export const wire = (x: unknown): string => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

export const planDto = (plan: IbPlanView): IbPlanDto => JSON.parse(wire(plan))

export const logDto = (r: IbDayLogRow): IbLogDto => ({
  id: r.id, tradeDate: r.tradeDate, kind: r.kind, createdAt: r.createdAt, engineVersion: r.engineVersion,
  state: JSON.parse(r.stateJson), orders: JSON.parse(r.ordersJson), explain: JSON.parse(r.explainJson),
})

export const orderDto = (o: IbOrder): IbOrderDto =>
  ({ side: o.side, type: o.type, kind: o.kind, price: o.price === null ? null : o.price.toString(), shares: o.shares, remarks: [...o.remarks] })

/**
 * The daily log row of a plan: the state without the orders and the explanation (the assumed splits are part of it), the orders, the
 * explanation, and the engine version.
 */
export function logRow(kind: IbLogKind, runId: number, cycleSeq: number, plan: IbPlanView): NewIbDayLog {
  const { orders, explain, ...state } = plan
  return {
    runId, tradeDate: plan.date, kind, stateJson: wire({ ...state, cycleSeq }), ordersJson: wire(orders.map(orderDto)), explainJson: wire(explain),
    engineVersion: IB_ENGINE_VERSION,
  }
}

/** What the Telegram message shows. Only for a plan that is not blocked. */
export function ordersViewOf(run: IbRunRow, cycle: IbCycleRow, plan: IbPlanView): IbOrdersView {
  const { kind, ref, lastClose } = plan
  if (plan.blocked !== null || ref === null || lastClose === null || kind === 'held' || kind === 'cycle-ended') {
    throw new Error(`ib run ${run.id}: no orders to show for ${plan.date} (${plan.blocked ?? kind})`)
  }
  return {
    runId: run.id, name: run.name, ticker: run.ticker, date: plan.date, provisional: plan.provisional, cycleSeq: cycle.seq,
    kind, reverseDay: plan.reverseDay, reverseEnteredOn: plan.reverseEnteredOn, reverseReason: plan.reverseReason,
    t: plan.t, splits: cycle.splits, starPpm: plan.starPpm, starPrice: plan.starPrice, ref, lastClose,
    shares: plan.shares, avg: plan.avg, cashCents: plan.cashCents,
    orders: plan.orders.map((o) => ({ ...o, remarks: [...o.remarks] })), warnings: [...plan.warnings],
    assumedSplits: plan.assumedSplits.map((s) => ({ ...s })),
  }
}
