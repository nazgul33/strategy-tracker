import type { ISODate } from '@st/core'
import { todayEt } from './ny-time'
import { ordersOutOf } from './orders-out'
import type { RunSplitAnswerRow } from './run-split-types'
import { near } from './split-calendar'
import { figuresAnswer } from './split-open-find'
import type { SplitPauseRepos } from './split-pause-types'
import type { SplitPauseRun } from './split-open'
import { scaleOrders, type TodayAnswer, type TodayFill } from './today-answer'

interface Dated { side: 'buy' | 'sell'; shares: number; price: bigint; filledOn: ISODate }

async function rowsOf(repos: SplitPauseRepos, { id, strategy }: Pick<SplitPauseRun, 'id' | 'strategy'>): Promise<[Dated[], Dated[]]> {
  if (strategy === 'mr') {
    return Promise.all([repos.fillRepo.listForRun(id), repos.pendingRepo.listPending().then((rows) => rows.filter((r) => r.runId === id))])
  }
  if (strategy === 'vr') return Promise.all([repos.vrFillRepo.listForRun(id), repos.vrPendingRepo.listForRun(id, 'pending')])
  return ibRowsOf(repos, id)
}

/** An IB run's fills are read from its own two repos alone. */
type IbFills = Pick<SplitPauseRepos, 'ibFillRepo' | 'ibPendingRepo'>

const ibRowsOf = (repos: IbFills, id: number): Promise<[Dated[], Dated[]]> =>
  Promise.all([repos.ibFillRepo.listForRun(id), repos.ibPendingRepo.listForRun(id, 'pending')])

/** The booked rows of `today`, then the waiting ones. */
function datedOn([booked, waiting]: [Dated[], Dated[]], today: ISODate): TodayFill[] {
  const of = (rows: Dated[], isWaiting: boolean): TodayFill[] => rows.filter((r) => r.filledOn === today)
    .map((r) => ({ side: r.side, shares: r.shares, price: r.price, waiting: isWaiting }))
  return [...of(booked, false), ...of(waiting, true)]
}

/** The run's fills dated `today`: the booked ones, then those that wait in Pending. */
export async function fillsOfToday(repos: SplitPauseRepos, run: Pick<SplitPauseRun, 'id' | 'strategy'>, today: ISODate): Promise<TodayFill[]> {
  return datedOn(await rowsOf(repos, run), today)
}

/** `fillsOfToday` of an IB run, for a reader that holds the IB repos only. */
export async function ibFillsOfToday(repos: IbFills, runId: number, today: ISODate): Promise<TodayFill[]> {
  return datedOn(await ibRowsOf(repos, runId), today)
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

/**
 * The split event of the run closed last today, null with none. `answer` is the answer that closed it, undefined when no answer did: the
 * orders at the broker are from before an answer with figures, and after "no split" they stand.
 */
export async function splitClosedToday(repos: SplitPauseRepos, runId: number, today: ISODate): Promise<{ answer: RunSplitAnswerRow | undefined } | null> {
  const closed = (await repos.splitEventRepo.listForRun(runId))
    .filter((e) => e.closedAt !== null && todayEt(new Date(e.closedAt * 1000)) === today)
    .sort((a, b) => a.closedAt! - b.closedAt!).at(-1)
  if (!closed) return null
  if (closed.closedBy !== 'answered') return { answer: undefined }
  return { answer: (await repos.runSplitRepo.listForRun(runId)).find((a) => near(a.effectiveOn, closed.effectiveOn)) }
}

/**
 * The reply of the fill rule for an MR or VR run, null when no fill stops a new list. `followed`: the split answer the orders he may have are
 * from before; they are listed as they were then, and with its ratio in the new terms too. Never a "no split", which leaves them as they are.
 */
export async function fillRuleAnswer(
  repos: SplitPauseRepos, run: SplitPauseRun, today: ISODate, followed: RunSplitAnswerRow | undefined,
): Promise<TodayAnswer | null> {
  const { stop, fills } = await stopForFills(repos, run, today)
  if (stop === null) return null
  if (stop === 'deleted-fills') return { kind: 'none', why: stop }
  const ratio = followed?.numerator && followed.denominator ? { numerator: followed.numerator, denominator: followed.denominator } : null
  const voided = scaleOrders(await ordersOutOf(repos, run, today, followed?.id), ratio)
  return { kind: 'fill', fills, voided, numerator: ratio?.numerator ?? null, denominator: ratio?.denominator ?? null }
}
