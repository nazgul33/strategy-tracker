import type { ISODate } from '@st/core'
import type { Lang } from '@st/telegram/i18n'
import { renderSplitHoldStatusLine } from '@st/telegram/split-holds'
import { loadSplitHold, type SplitHoldRepos, type SplitHoldRun } from '../domain/run-split-hold'

interface Lister { list(): Promise<(SplitHoldRun & { name: string })[]> }
export type SplitHoldStatusRepos = SplitHoldRepos & { runRepo: Lister; vrRunRepo: Lister }

/** One line for each held MR and VR run (an active or paused run with a split no answer covers), MR first: what `/status` and `/orders` add. A run whose hold cannot be read is logged and left out. */
export async function splitHoldStatusLines(repos: SplitHoldStatusRepos, today: ISODate, lang: Lang): Promise<string[]> {
  const lines: string[] = []
  for (const [strategy, repo] of [['MR', repos.runRepo], ['VR', repos.vrRunRepo]] as const) {
    for (const run of await repo.list()) {
      if (run.status === 'closed') continue
      try {
        const { hold } = await loadSplitHold(repos, run, today)
        if (hold !== null) lines.push(renderSplitHoldStatusLine({ strategy, runId: run.id, name: run.name, ticker: run.ticker, ...hold }, lang))
      } catch (e) {
        console.error('split hold status failed:', { runId: run.id }, String(e))
      }
    }
  }
  return lines
}
