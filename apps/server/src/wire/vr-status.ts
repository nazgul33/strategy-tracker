import type { ISODate } from '@st/core'
import { buyInstructionShares, vrBooks } from '@st/strategies/value-rebalancing'
import { renderVrOrders, renderVrStatus } from '@st/telegram/vr'
import type { Lang } from '@st/telegram/i18n'
import type { RunStatus } from '../domain/repo-types'
import { closeThroughAnswers } from '../domain/run-split-prefill'
import { loadSplitHold, type SplitHoldRepos } from '../domain/run-split-hold'
import type { RunSplitRepo } from '../domain/run-split-types'
import type { VrRepos, VrRunRow } from '../domain/vr/repo-types'
import { vrSplitsOf } from '../domain/vr/split-read'
import { ladderOf, lastCloseOf, toEngineFill } from '../domain/vr/view'

type StatusRepos = VrRepos & { runSplitRepo: Pick<RunSplitRepo, 'listForRun'> }
type OrdersRepos = StatusRepos & SplitHoldRepos & { priceHistoryRepo: { listForTicker(ticker: string): Promise<{ tradeDate: string; close: bigint }[]> } }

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

/** The hold of the run on `today` and the splits read with it; a run whose hold cannot be read is logged and not held. */
async function holdOf(repos: OrdersRepos, run: VrRunRow, today: ISODate) {
  try {
    const { hold, splits } = await loadSplitHold(repos, run, today)
    return { held: hold !== null, splits }
  } catch (e) {
    console.error('vr orders split hold failed:', { runId: run.id }, String(e))
    return { held: false, splits: [] }
  }
}

/**
 * The rungs still open, per active run, marked when the run is held for a split; a run with no shares gets its buy line when a close is stored.
 * A run with no cycle or nothing to list adds nothing.
 */
export function vrOrdersBlocks(repos: OrdersRepos, lang: Lang, today: ISODate): Promise<string[]> {
  return blocksOf(repos, ['active'], async (run) => {
    const { fills, answers, books, cycle } = await load(repos, run.id)
    const { buy, sell } = ladderOf(cycle, books.shares, fills, answers)
    const { held, splits } = await holdOf(repos, run, today)
    let instruction = null
    if (books.shares === 0) {
      const stored = lastCloseOf(await repos.priceHistoryRepo.listForTicker(run.ticker))
      if (stored !== null) {
        const targetCents = cycle?.vCents ?? run.initialVCents
        const lastClose = closeThroughAnswers(stored, answers, splits, today)
        instruction = { shares: buyInstructionShares(targetCents, lastClose), targetCents, lastClose }
      }
    }
    if (buy.length === 0 && sell.length === 0 && instruction === null) return null
    return renderVrOrders({ runId: run.id, ticker: run.ticker, buy, sell, held, instruction }, lang)
  })
}
