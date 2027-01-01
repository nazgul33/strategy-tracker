import type { ISODate } from '@st/core'
import { t, type Lang } from '@st/telegram/i18n'
import { splitPauseLine } from '@st/telegram/split-pause'
import { liveRuns, openSplitDto, type OpenSplitRepos } from '../domain/split-open'

export type SplitStatusRepos = OpenSplitRepos & Parameters<typeof liveRuns>[0]

/**
 * One line for each paused run of any strategy that has an open split, MR first: what `/status` and `/orders` start with. A run he paused
 * himself counts too; a run whose split cannot be read is logged and left out.
 */
export async function openSplitStatusLines(repos: SplitStatusRepos, today: ISODate, lang: Lang): Promise<string[]> {
  const lines: string[] = []
  for (const run of await liveRuns(repos)) {
    if (run.status !== 'paused') continue
    try {
      const split = await openSplitDto(repos, run, today)
      if (split === null) continue
      lines.push(t('split-pause-status', lang, { id: run.id, name: run.name, ticker: run.ticker, line: splitPauseLine(split, lang) }))
    } catch (e) {
      console.error('split status failed:', { runId: run.id }, String(e))
    }
  }
  return lines
}
