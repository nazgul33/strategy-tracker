import type { ISODate } from '@st/core'
import { todayEt } from '../ny-time'
import { takeIn, type IntakeDeps } from './intake'
import type { AccountRun, RunBrokerRepo } from './repo-types'

/**
 * The runs an owner order may belong to: not closed, on the account, the order's ticker, and linked on a New York day on or before
 * the order's trade date, so a new run never picks up the owner's earlier trades.
 */
export async function candidatesFor(
  repos: { runBrokerRepo: Pick<RunBrokerRepo, 'runsOnAccount'> }, accountId: number, ticker: string, tradeDate: ISODate,
): Promise<AccountRun[]> {
  const runs = await repos.runBrokerRepo.runsOnAccount(accountId)
  return runs.filter((r) => r.status !== 'closed' && r.ticker === ticker && todayEt(new Date(r.createdAt)) <= tradeDate)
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
