import type { ISODate } from '@st/core'
import { todayEt } from './ny-time'
import { figuresAnswer } from './split-open-find'
import type { SplitPauseRepos } from './split-pause-types'
import type { SplitPauseRun } from './split-open'
import type { TodayFill } from './today-answer'

interface Dated { side: 'buy' | 'sell'; shares: number; price: bigint; filledOn: ISODate }

async function rowsOf(repos: SplitPauseRepos, { id, strategy }: Pick<SplitPauseRun, 'id' | 'strategy'>): Promise<[Dated[], Dated[]]> {
  if (strategy === 'mr') {
    return Promise.all([repos.fillRepo.listForRun(id), repos.pendingRepo.listPending().then((rows) => rows.filter((r) => r.runId === id))])
  }
  if (strategy === 'vr') return Promise.all([repos.vrFillRepo.listForRun(id), repos.vrPendingRepo.listForRun(id, 'pending')])
  return Promise.all([repos.ibFillRepo.listForRun(id), repos.ibPendingRepo.listForRun(id, 'pending')])
}

/** The run's fills dated `today`: the booked ones, then those that wait in Pending. */
export async function fillsOfToday(repos: SplitPauseRepos, run: Pick<SplitPauseRun, 'id' | 'strategy'>, today: ISODate): Promise<TodayFill[]> {
  const [booked, waiting] = await rowsOf(repos, run)
  const of = (rows: Dated[], isWaiting: boolean): TodayFill[] => rows.filter((r) => r.filledOn === today)
    .map((r) => ({ side: r.side, shares: r.shares, price: r.price, waiting: isWaiting }))
  return [...of(booked, false), ...of(waiting, true)]
}

/** The fill rule of section 5 for MR and VR. `deleted-fills`: an event with `hadFills` was closed today by an answer with figures. */
export async function stopForFills(repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate): Promise<{ stop: null | 'fill' | 'deleted-fills'; fills: TodayFill[] }> {
  const fills = await fillsOfToday(repos, run, today)
  if (fills.length > 0) return { stop: 'fill', fills }
  const [events, answers] = await Promise.all([repos.splitEventRepo.listForRun(run.id), repos.runSplitRepo.listForRun(run.id)])
  const deleted = events.some((e) => e.hadFills && e.closedBy === 'answered' && e.closedAt !== null && todayEt(new Date(e.closedAt * 1000)) === today
    && figuresAnswer(answers, e.effectiveOn) !== undefined)
  return { stop: deleted ? 'deleted-fills' : null, fills }
}
