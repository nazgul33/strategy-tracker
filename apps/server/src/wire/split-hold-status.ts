import type { ISODate } from '@st/core'
import { t, type Lang } from '@st/telegram/i18n'
import { splitPauseLine } from '@st/telegram/split-pause'
import { liveRuns, openSplitDto, type OpenSplitRepos } from '../domain/split-open'
import { pauseLineText } from './split-pause-line'

export type SplitStatusRepos = OpenSplitRepos & Parameters<typeof liveRuns>[0]

/**
 * One line for each paused run of any strategy that has an open split, MR first: what `/status` and `/orders` start with. A run he paused
 * himself counts too. A run a split paused is named also when nothing is open any more (answered, or the split is gone), with the text of the
 * day's line: it still waits for his Resume. A run whose split cannot be read is logged and left out.
 */
export async function openSplitStatusLines(repos: SplitStatusRepos, today: ISODate, lang: Lang): Promise<string[]> {
  const lines: string[] = []
  for (const run of await liveRuns(repos)) {
    if (run.status !== 'paused') continue
    try {
      const split = await openSplitDto(repos, run, today)
      if (split !== null) {
        lines.push(t('split-pause-status', lang, { id: run.id, name: run.name, ticker: run.ticker, line: splitPauseLine(split, lang) }))
      } else if (run.pauseCause === 'split') {
        const left = await pauseLineText(repos, run, today, lang)
        if (left !== null) lines.push(left)
      }
    } catch (e) {
      console.error('split status failed:', { runId: run.id }, String(e))
    }
  }
  return lines
}
