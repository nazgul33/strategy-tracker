import type { ISODate } from '@st/core'
import type { IbRepos } from './repo-types'

// The day the outside calendar called closed, per repositories object. In memory only: after a restart it is empty until a pass has asked again.
const closed = new WeakMap<object, ISODate>()

export const closedAnswer = (repos: object): ISODate | null => closed.get(repos) ?? null

export function noteClosedAnswer(repos: object, day: ISODate | null): void {
  if (day === null) closed.delete(repos)
  else closed.set(repos, day)
}

type MarkRepos = { ibDayNoticeRepo: Pick<IbRepos['ibDayNoticeRepo'], 'has'> }

/** Whether the owner pressed "The market is open" for the run on `day`. */
export const marketOpenMarked = (repos: MarkRepos, runId: number, day: ISODate): Promise<boolean> =>
  repos.ibDayNoticeRepo.has(runId, day, 'market-open')

/** Whether the closed answer holds the run's `day`: the outside calendar called it closed and the run has no mark. */
export async function closedForRun(repos: MarkRepos, runId: number, day: ISODate): Promise<boolean> {
  return closedAnswer(repos) === day && !(await marketOpenMarked(repos, runId, day))
}
