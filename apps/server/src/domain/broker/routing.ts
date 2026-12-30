import type { ISODate } from '@st/core'
import { todayEt } from '../ny-time'
import { takeIn, type IntakeDeps } from './intake'
import type { AccountRun, BrokerOrderRow, BrokerRoute, RunBrokerRepo } from './repo-types'

/**
 * The runs an owner order may belong to: not closed, on the account, the order's ticker, and linked on a New York day on or before
 * the order's trade date, so a new run does not pick up orders of earlier trading days. From 20:00 New York the trade date is the next
 * trading day, so a run linked after such an order was placed can still be a candidate.
 */
export async function candidatesFor(
  repos: { runBrokerRepo: Pick<RunBrokerRepo, 'runsOnAccount'> }, accountId: number, ticker: string, tradeDate: ISODate,
): Promise<AccountRun[]> {
  return candidatesIn(await repos.runBrokerRepo.runsOnAccount(accountId), ticker, tradeDate)
}

/** `candidatesFor` over runs already read. */
export function candidatesIn(runs: readonly AccountRun[], ticker: string, tradeDate: ISODate): AccountRun[] {
  return runs.filter((r) => r.status !== 'closed' && r.ticker === ticker && todayEt(new Date(r.createdAt)) <= tradeDate)
}

/**
 * An owner order that is final with filled shares and untaken, whose route is `none` although it is whole-share and not type `other` (it was first
 * seen when no run could own it): its candidates are worked out again as at first sight. One candidate: `run`; two or more: `wait` (the sync turns
 * it into an ask); none: `none` stays and one line says so. Answers the order's route and run id after the rule. `fractional` is true for an order
 * that the read shows with a fraction, and null for an order the read does not show (it is left as it is).
 */
export async function rerouteAtFinality(deps: IntakeDeps, order: BrokerOrderRow, fractional: boolean | null): Promise<{ route: BrokerRoute; runId: number | null }> {
  const same = { route: order.route, runId: order.runId }
  if (order.origin !== 'owner' || order.route !== 'none' || order.takenAt !== null || order.filledShares <= 0 || order.type === 'other' || fractional !== false) return same
  const runs = await candidatesFor(deps.repos, order.accountId, order.ticker, order.tradeDate)
  if (runs.length === 1) {
    await deps.repos.brokerOrderRepo.setRoute(order.id, 'run', runs[0]!.runId)
    return { route: 'run', runId: runs[0]!.runId }
  }
  if (runs.length > 1) {
    await deps.repos.brokerOrderRepo.setRoute(order.id, 'wait', null)
    return { route: 'wait', runId: null }
  }
  deps.log(`broker order ${order.ticker} ${order.brokerOrderDate} #${order.brokerOrderNo} not taken in: no run`)
  return same
}

export type AnswerOutcome =
  | { kind: 'now'; route: 'run'; runId: number; written: number } | { kind: 'now'; route: 'personal' }
  | { kind: 'before'; route: 'run' | 'personal'; runId: number | null } | { kind: 'stale' } | { kind: 'no-ask' }

/**
 * The owner's answer to an ask. The first answer wins (a guarded update); a run that is no longer a candidate is stale and writes nothing.
 * A run answer takes the order in under the run's lock; Personal takes it without a row.
 */
export async function answerRoute(
  deps: IntakeDeps, orderId: number, to: { route: 'run'; runId: number } | { route: 'personal' },
): Promise<AnswerOutcome> {
  const { brokerOrderRepo } = deps.repos
  const told = (route: string, runId: number | null): AnswerOutcome | null =>
    route === 'run' || route === 'personal' ? { kind: 'before', route, runId } : null
  const order = await brokerOrderRepo.get(orderId)
  if (order === null) return { kind: 'no-ask' }
  if (order.route !== 'asked') return (order.answeredAt !== null ? told(order.route, order.runId) : null) ?? { kind: 'no-ask' }
  if (to.route === 'run') {
    const live = await candidatesFor(deps.repos, order.accountId, order.ticker, order.tradeDate)
    if (!live.some((r) => r.runId === to.runId)) return { kind: 'stale' }
  }
  if (!(await brokerOrderRepo.answer(orderId, to))) {
    const now = await brokerOrderRepo.get(orderId)
    return (now ? told(now.route, now.runId) : null) ?? { kind: 'no-ask' }
  }
  if (to.route === 'personal') {
    await brokerOrderRepo.markTaken(orderId)
    return { kind: 'now', route: 'personal' }
  }
  const answered = (await brokerOrderRepo.get(orderId))!
  return { kind: 'now', route: 'run', runId: to.runId, written: await takeIn(deps, answered, to.runId) }
}
