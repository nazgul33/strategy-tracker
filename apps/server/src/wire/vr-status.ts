import type { ISODate } from '@st/core'
import { buyInstructionShares, vrBooks } from '@st/strategies/value-rebalancing'
import { renderVrOrders, renderVrStatus } from '@st/telegram/vr'
import type { Lang } from '@st/telegram/i18n'
import type { RunStatus } from '../domain/repo-types'
import { closeThroughAnswers } from '../domain/run-split-prefill'
import type { RunSplitAnswerRow, RunSplitRepo } from '../domain/run-split-types'
import { openSplitFor, type OpenSplitRepos } from '../domain/split-open'
import type { VrRepos, VrRunRow } from '../domain/vr/repo-types'
import { vrPauseRun, vrSplitsOf } from '../domain/vr/split-read'
import { ladderOf, lastCloseOf, toEngineFill } from '../domain/vr/view'

type StatusRepos = VrRepos & { runSplitRepo: Pick<RunSplitRepo, 'listForRun'> }
type OrdersRepos = StatusRepos & OpenSplitRepos

// Reads are unlocked, like MR's /status.
async function blocksOf(repos: StatusRepos, statuses: RunStatus[], build: (run: VrRunRow) => Promise<string | null>): Promise<string[]> {
  const blocks: string[] = []
  for (const run of await repos.vrRunRepo.list()) {
    if (!statuses.includes(run.status)) continue
    const block = await build(run)
    if (block !== null) blocks.push(block)
  }
  return blocks
}

async function load(repos: StatusRepos, runId: number) {
  const fills = await repos.vrFillRepo.listForRun(runId)
  const moves = await repos.vrCashRepo.listForRun(runId)
  const answers = await repos.runSplitRepo.listForRun(runId)
  return { fills, answers, books: vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers)), cycle: await repos.vrCycleRepo.latest(runId) }
}

/** Active and paused runs, with a marker on a paused one and the count of fills waiting to be confirmed. */
export function vrStatusBlocks(repos: StatusRepos, lang: Lang): Promise<string[]> {
  return blocksOf(repos, ['active', 'paused'], async (run) => {
    const { books, cycle } = await load(repos, run.id)
    return renderVrStatus({
      runId: run.id, ticker: run.ticker, shares: books.shares, poolCents: books.poolCents,
      vCents: cycle?.vCents ?? null, bandMinCents: cycle?.bandMinCents ?? null, bandMaxCents: cycle?.bandMaxCents ?? null,
      paused: run.status === 'paused', waiting: await repos.vrPendingRepo.countPending(run.id),
    }, lang)
  })
}

/** Whether the run has an open split on `today`, and the splits read with it; null (logged) when that cannot be read. */
async function splitCheck(repos: OrdersRepos, run: VrRunRow, today: ISODate, answers: RunSplitAnswerRow[]) {
  try {
    const { open, splits } = await openSplitFor({ ...repos, runSplitRepo: { listForRun: async () => answers } }, vrPauseRun(run), today)
    return { open: open !== null, splits }
  } catch (e) {
    console.error('vr orders split check failed:', { runId: run.id }, String(e))
    return null
  }
}

/**
 * The rungs still open, per active run; a run with no shares gets its buy line when a close is stored. A run with an open split, with no cycle
 * or with nothing to list adds nothing; one whose split check fails says so and shows no order.
 */
export function vrOrdersBlocks(repos: OrdersRepos, lang: Lang, today: ISODate): Promise<string[]> {
  return blocksOf(repos, ['active'], async (run) => {
    const { fills, answers, books, cycle } = await load(repos, run.id)
    const split = await splitCheck(repos, run, today, answers)
    if (split?.open) return null
    const { buy, sell } = ladderOf(cycle, books.shares, fills, answers)
    const stored = books.shares === 0 ? lastCloseOf(await repos.priceHistoryRepo.listForTicker(run.ticker)) : null
    if (split === null) {
      if (buy.length === 0 && sell.length === 0 && stored === null) return null
      return renderVrOrders({ runId: run.id, ticker: run.ticker, buy: [], sell: [], unchecked: true }, lang)
    }
    let instruction = null
    if (stored !== null) {
      const targetCents = cycle?.vCents ?? run.initialVCents
      const lastClose = closeThroughAnswers(stored, answers, split.splits, today)
      instruction = { shares: buyInstructionShares(targetCents, lastClose), targetCents, lastClose }
    }
    if (buy.length === 0 && sell.length === 0 && instruction === null) return null
    return renderVrOrders({ runId: run.id, ticker: run.ticker, buy, sell, instruction }, lang)
  })
}
