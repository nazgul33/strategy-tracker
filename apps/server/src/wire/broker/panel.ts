import type { ISODate } from '@st/core'
import type { IntakeDeps } from '../../domain/broker/intake'
import type { BrokerAccountRepo, BrokerFillRepo, BrokerOrderRepo, BrokerOrderRow, RunBrokerRepo } from '../../domain/broker/repo-types'
import { answerRoute, candidatesFor, candidatesIn, type AnswerOutcome } from '../../domain/broker/routing'
import { toAskWire, toOrderWire, toReservationWire, type RunBrokerWire } from '../../domain/broker/run-broker-wire'
import type { BrokerNotices } from './notices'

export interface PanelRepos {
  runBrokerRepo: Pick<RunBrokerRepo, 'get' | 'runsOnAccount'>
  brokerAccountRepo: Pick<BrokerAccountRepo, 'labelOf'>
  brokerOrderRepo: Pick<BrokerOrderRepo, 'forRun' | 'unroutedFor' | 'asksFor' | 'get'>
  brokerFillRepo: Pick<BrokerFillRepo, 'forOrder'>
  /** A run with no broker row is an mPOP run when one of these has it. */
  runRepo: { get(id: number): Promise<unknown | null> }
  vrRunRepo: { get(id: number): Promise<unknown | null> }
  ibRunRepo: { get(id: number): Promise<unknown | null> }
}

export interface BrokerPanel {
  /** `{ broker: null }` for an mPOP run, null for no such run. */
  panel(runId: number): Promise<{ broker: RunBrokerWire | null } | null>
  /**
   * The owner's answer to an ask. `runId` is the panel's run (the order must be on its account and ticker, else no ask); null from Telegram.
   * A run answer that wrote rows sends the fills-waiting line.
   */
  answer(runId: number | null, orderId: number, to: { route: 'run'; runId: number } | { route: 'personal' }): Promise<AnswerOutcome>
  /** What a reply to an answer names: the order's number and ticker and the runs on its account. Null for no such order. */
  routeInfo(orderId: number): Promise<{ orderNo: string; ticker: string; runs: { id: number; name: string }[] } | null>
}

/** By trading day, then by the moment placed (a row without one after those that have one), then by id. */
const byDayThenPlaced = (a: BrokerOrderRow, b: BrokerOrderRow): number =>
  a.tradeDate.localeCompare(b.tradeDate) || (a.placedAt ?? Number.MAX_SAFE_INTEGER) - (b.placedAt ?? Number.MAX_SAFE_INTEGER) || a.id - b.id

export function makeBrokerPanel(deps: {
  repos: PanelRepos; intake: IntakeDeps; notices: BrokerNotices; liveState: (accountId: number) => 'up' | 'down' | 'off'; panelDay: () => ISODate
  /** Asked for the run's account before its live state is read, so a panel opened first sees the connection; it never rejects. */
  ensureLive?: (accountId: number) => Promise<void>
}): BrokerPanel {
  const { repos } = deps

  const exists = async (runId: number): Promise<boolean> =>
    (await repos.runRepo.get(runId)) !== null || (await repos.vrRunRepo.get(runId)) !== null || (await repos.ibRunRepo.get(runId)) !== null

  return {
    async panel(runId) {
      const link = await repos.runBrokerRepo.get(runId)
      if (link === null) return (await exists(runId)) ? { broker: null } : null
      const runs = await repos.runBrokerRepo.runsOnAccount(link.accountId)
      const run = runs.find((r) => r.runId === runId)
      const account = await repos.brokerAccountRepo.labelOf(link.accountId)
      if (run === undefined || account === null) return null
      await deps.ensureLive?.(link.accountId)
      const day = deps.panelDay()
      const own = (await repos.brokerOrderRepo.forRun(runId, day)).map((row) => ({ row, unrouted: false }))
      // Rows that no run owns yet are listed on every run that could own them (a closed run lists none).
      const loose = run.status === 'closed' ? [] : (await repos.brokerOrderRepo.unroutedFor(link.accountId, run.ticker, day))
        .filter((row) => candidatesIn(runs, row.ticker, row.tradeDate).some((c) => c.runId === runId)).map((row) => ({ row, unrouted: true }))
      const rows = [...own, ...loose].sort((a, b) => a.row.id - b.row.id)
      const orders = rows.filter((r) => r.row.kind === 'order').sort((a, b) => byDayThenPlaced(a.row, b.row))
      const asks: RunBrokerWire['asks'] = []
      if (run.status !== 'closed') {
        for (const ask of await repos.brokerOrderRepo.asksFor(link.accountId, run.ticker)) {
          const candidates = await candidatesFor(repos, link.accountId, ask.ticker, ask.tradeDate)
          if (candidates.some((c) => c.runId === runId)) asks.push(toAskWire(ask, await repos.brokerFillRepo.forOrder(ask.id)))
        }
      }
      return {
        broker: {
          account: { id: link.accountId, nickname: account.nickname, platform: account.platform, accountLast4: account.accountLast4 },
          level: link.level, live: deps.liveState(link.accountId), day,
          orders: orders.map((r) => toOrderWire(r.row, r.unrouted)),
          reservations: rows.filter((r) => r.row.kind === 'reservation').map((r) => toReservationWire(r.row, r.unrouted)),
          asks,
        },
      }
    },

    async answer(runId, orderId, to) {
      const order = await repos.brokerOrderRepo.get(orderId)
      if (order === null) return { kind: 'no-ask' }
      if (runId !== null) {
        const link = await repos.runBrokerRepo.get(runId)
        const own = link === null ? undefined : (await repos.runBrokerRepo.runsOnAccount(link.accountId)).find((r) => r.runId === runId)
        if (link === null || link.accountId !== order.accountId || own?.ticker !== order.ticker) return { kind: 'no-ask' }
        // A panel answers for its own run only: the run must still be a candidate and a run answer must name it. An order that was answered
        // already is left to `answerRoute`, which tells the stored route.
        if (order.route === 'asked') {
          const candidates = await candidatesFor(repos, order.accountId, order.ticker, order.tradeDate)
          if (!candidates.some((c) => c.runId === runId) || (to.route === 'run' && to.runId !== runId)) return { kind: 'stale' }
        }
      }
      const outcome = await answerRoute(deps.intake, orderId, to)
      if (outcome.kind === 'now' && outcome.route === 'run' && outcome.written > 0) {
        const platform = (await repos.brokerAccountRepo.labelOf(order.accountId))?.platform ?? ''
        await deps.notices.fillsWaiting({ runId: outcome.runId, ticker: order.ticker, n: outcome.written, platform })
      }
      return outcome
    },

    async routeInfo(orderId) {
      const order = await repos.brokerOrderRepo.get(orderId)
      if (order === null) return null
      const runs = await repos.runBrokerRepo.runsOnAccount(order.accountId)
      return { orderNo: order.brokerOrderNo ?? String(order.id), ticker: order.ticker, runs: runs.map((r) => ({ id: r.runId, name: r.name })) }
    },
  }
}
