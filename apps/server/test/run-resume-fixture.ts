import type { SplitEventRow, SplitFound } from '../src/domain/run-split-types'
import { pauseRunOf, type PauseStrategy } from '../src/domain/split-open'
import type { TodayAnswer } from '../src/domain/today-answer'
import type { ResumeDeps, SplitHooks } from '../src/wire/run-resume'
import { TODAY, splitWorld } from './split-open-fixture'

/** A time of TODAY given in UTC; New York is five hours behind. */
export const utc = (time: string) => new Date(`${TODAY}T${time}:00Z`)
export const SENT: TodayAnswer = { kind: 'sent', same: false }

/** `splitWorld` at 10:45 New York with hooks that record their calls in `calls`; `over` adds to what a hook does. */
export function resumeWorld(over: Partial<SplitHooks> = {}) {
  const w = splitWorld()
  const calls: string[] = []
  const deps: ResumeDeps = {
    repos: w.repos, allowedChatIds: ['42'], lang: 'en', today: () => TODAY, now: () => utc('15:45'), send: async () => {},
    splitHooks: {
      look: async (ticker) => { calls.push(`look ${ticker}`); await over.look?.(ticker) },
      sendToday: async (runId) => { calls.push(`sendToday ${runId}`); return (await over.sendToday?.(runId)) ?? SENT },
    },
  }
  /** A run as a split of `found` left it: paused by the app, with its open event and, for IB, its hold. */
  const stopped = async (kind: PauseStrategy, found: SplitFound = 'recorded', patch: Partial<SplitEventRow> = {}) => {
    const run = await w.run(kind)
    await w.repos.splitEventRepo.open({
      runId: run.id, effectiveOn: patch.effectiveOn ?? TODAY, found, numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1,
      ...(kind === 'ib' ? { ibHold: { from: TODAY, as: { splitTrigger: 'premarket', priceBefore: 1_201_000n, priceAfter: 604_000n } } } : {}),
    })
    return (await pauseRunOf(w.repos, run.id))!
  }
  /** A run the owner paused himself. */
  const ownPause = async (kind: PauseStrategy) => {
    const run = await w.run(kind)
    if (kind === 'ib') {
      await w.repos.ibHoldRepo.insert({ runId: run.id, fromDate: TODAY, toDate: null, reason: 'owner' })
      await w.repos.ibRunRepo.updateStatus(run.id, 'paused', null)
    } else await (kind === 'mr' ? w.repos.runRepo : w.repos.vrRunRepo).updateStatus(run.id, 'paused')
    return (await pauseRunOf(w.repos, run.id))!
  }
  const statusOf = async (runId: number) => {
    const r = (await pauseRunOf(w.repos, runId))!
    return [r.status, r.pauseCause]
  }
  return { ...w, deps, calls, stopped, ownPause, statusOf }
}
