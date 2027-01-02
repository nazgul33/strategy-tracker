import type { ISODate } from '@st/core'
import type { NyNow } from '../src/domain/ib/order-day'
import type { IbSplitTrigger } from '../src/domain/ib/repo-types'
import { holdSplitOn } from '../src/domain/ib/split-hold-rule'
import type { SplitEventRepo } from '../src/domain/run-split-types'
import type { SplitPauseRepos } from '../src/domain/split-pause-types'
import { resumeRun, type ResumeAnswer } from '../src/wire/run-resume'
import { noHooks } from './no-hooks'

/** A run the app paused for a suspected split from `from`: the split's event and the run's open `split-suspected` hold. */
export async function openHeld(
  repos: { splitEventRepo: Pick<SplitEventRepo, 'open'> }, runId: number, from: ISODate, trigger: IbSplitTrigger = 'closes',
): Promise<void> {
  await repos.splitEventRepo.open({
    runId, effectiveOn: holdSplitOn({ fromDate: from, splitTrigger: trigger }), found: trigger === 'missing' ? 'missing' : 'jump',
    numerator: null, denominator: null, seen: null, was: 'active', hadFills: false, at: Date.parse(`${from}T09:30:00Z`) / 1000,
    ibHold: { from, as: { splitTrigger: trigger, priceBefore: null, priceAfter: null } },
  })
}

/** The owner's Resume at `now`, with hooks that send nothing; the answer's kind. */
export async function resumeIb(repos: SplitPauseRepos, runId: number, now: NyNow): Promise<ResumeAnswer['kind']> {
  const answer = await resumeRun(
    { repos, allowedChatIds: [], lang: 'en', today: () => now.today, now: () => new Date(now.at * 1000), send: async () => {}, splitHooks: noHooks }, runId)
  return answer.kind
}
