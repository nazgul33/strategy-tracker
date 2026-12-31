import { ibNowOf, orderDay } from '../domain/ib/order-day'
import type { IbRepos, IbRunRow } from '../domain/ib/repo-types'
import { todayEt } from '../domain/ny-time'
import { withRunLock } from '../domain/run-lock'
import type { DayDeps } from '../pipeline/day'
import { BOOKS_CHANGED_MARK, noticeBooksChanged, type IbAfterWriteDeps } from './ib-after-write'

/** The jobs' dependencies as the plain notice takes them; `send` and the chats are read when called. */
export const afterWriteDepsOf = (deps: DayDeps): IbAfterWriteDeps => ({
  repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: deps.digestLang, today: deps.today, now: deps.now,
})

/**
 * The end of a pass: the plain notice for each active run whose order day has a fixed part, so that one that reached no chat goes out once a
 * chat works (`noticeBooksChanged` says nothing for a day already told). Never throws; a run that goes wrong is logged and the others go on.
 */
export async function noticeChangedRuns(deps: DayDeps, runs: readonly IbRunRow[]): Promise<void> {
  for (const run of runs.filter((r) => r.status === 'active')) {
    try {
      const day = orderDay(ibNowOf(deps).now)
      if ((await deps.repos.ibDayPlanRepo.forDates(run.id, [day])).length === 0) continue
      await noticeBooksChanged(run, afterWriteDepsOf(deps))
    } catch (e) {
      console.error('[ib-orders-changed] pass check failed:', { runId: run.id }, String(e))
    }
  }
}

/**
 * At start-up, before anything can tell: a `books-changed` mark of an active or paused run's order day with no `changed` log row was claimed by
 * a server that stopped before the notice was told (or right after, and then the notice goes out once more). It is removed, so that the next
 * trigger tells the owner. Never throws.
 */
export async function clearUntoldBooksMarks(repos: Pick<IbRepos, 'ibRunRepo' | 'ibDayNoticeRepo' | 'ibDayLogRepo'>, at: Date): Promise<void> {
  try {
    const day = orderDay(ibNowOf({ today: () => todayEt(at), now: () => at }).now)
    for (const run of (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' || r.status === 'paused')) {
      try {
        await withRunLock(run.id, async () => {
          if (!(await repos.ibDayNoticeRepo.has(run.id, day, BOOKS_CHANGED_MARK))) return
          if (await repos.ibDayLogRepo.latestForDate(run.id, day, ['changed'])) return
          await repos.ibDayNoticeRepo.remove(run.id, day, BOOKS_CHANGED_MARK)
          console.log('[ib-orders-changed] untold mark removed:', { runId: run.id, tradeDate: day })
        })
      } catch (e) {
        console.error('[ib-orders-changed] start-up check of the mark failed:', { runId: run.id }, String(e))
      }
    }
  } catch (e) {
    console.error('[ib-orders-changed] start-up mark check failed:', String(e))
  }
}
