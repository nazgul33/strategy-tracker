import type { ISODate } from '@st/core'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { ordersOf } from './ib/sent-orders'
import type { OrderKind, OrderRecord } from './repo-types'
import type { SplitPauseRepos } from './split-pause-types'
import type { SplitPauseRun } from './split-open'
import type { OutOrder } from './today-answer'
import { vrSplitsOf } from './vr/split-read'
import { ladderOf, toEngineFill } from './vr/view'

const MR_KINDS: Record<OrderKind, Pick<OutOrder, 'side' | 'type'>> = {
  buy_loc: { side: 'buy', type: 'loc' }, sell_loc: { side: 'sell', type: 'loc' }, market_sell: { side: 'sell', type: 'market' },
  stop_sell: { side: 'sell', type: 'stop' },
}

const mrOrder = (o: OrderRecord): OutOrder => (
  { ...MR_KINDS[o.kind], shares: o.shares, price: MR_KINDS[o.kind].type === 'market' ? null : o.limitPrice, then: null }
)

async function mrOut(repos: SplitPauseRepos, runId: number, today: ISODate): Promise<OutOrder[]> {
  const todays = await repos.orderRepo.listForRun(runId, today)
  const open = todays.filter((o) => o.status === 'open')
  if (open.length > 0) return open.map(mrOrder)
  const voided = new Set((await repos.splitEventRepo.listForRun(runId)).flatMap((e) => e.voidedIds))
  return todays.filter((o) => voided.has(o.id)).map(mrOrder)
}

async function vrOut(repos: SplitPauseRepos, runId: number): Promise<OutOrder[]> {
  const [cycle, fills, moves, answers] = await Promise.all([
    repos.vrCycleRepo.latest(runId), repos.vrFillRepo.listForRun(runId), repos.vrCashRepo.listForRun(runId), repos.runSplitRepo.listForRun(runId),
  ])
  const { shares } = vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers))
  const ladder = ladderOf(cycle, shares, fills, answers)
  return (['buy', 'sell'] as const).flatMap((side) => ladder[side].map((r): OutOrder => ({ side, type: 'limit', shares: r.shares, price: r.price, then: null })))
}

async function ibOut(repos: SplitPauseRepos, runId: number, today: ISODate): Promise<OutOrder[]> {
  let parts: { ordersJson: string }[] = await repos.ibDayPlanRepo.forDates(runId, [today])
  if (parts.length === 0 && (await repos.ibDayCancelRepo.get(runId, today)) !== null) {
    const voided = await repos.ibDayPlanRepo.voidedParts(runId, today)
    parts = voided.filter((p) => p.voided === voided[0]!.voided)
  }
  return parts.flatMap((p) => ordersOf(p.ordersJson) ?? [])
    .map((o): OutOrder => ({ side: o.side, type: o.type === 'moc' ? 'market' : o.type, shares: o.shares, price: o.price, then: null }))
}

/** What he may have at the broker for the run today: MR the open rows of today, or those the event voided; VR the open rungs; IB the day's newest parts, live or voided. */
export function ordersOutOf(repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate): Promise<OutOrder[]> {
  if (run.strategy === 'mr') return mrOut(repos, run.id, today)
  if (run.strategy === 'vr') return vrOut(repos, run.id)
  return ibOut(repos, run.id, today)
}
