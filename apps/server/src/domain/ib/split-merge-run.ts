import { DomainError, isIsoDate, type ISODate } from '@st/core'
import type { NewPriceSplit } from '../repo-types'
import { near } from '../split-calendar'
import { afterClose, asOfDay, countsOn, refuseClosed } from './closed'
import { endsCycleAfter, guardCycleEnd, horizonOf } from './cycle-end'
import { beginWrite, checkWrite, endWrite, IbNotFoundError, landing, latestEnded } from './entry'
import { heldBefore } from './cycles'
import { endsCycle, loadIbParts, type IbParts } from './load'
import { orderDay } from './order-day'
import type { IbRunRow } from './repo-types'
import { brokenBy, endedBy, holds, refusedUntilSettled, releaseExplainedSiblings, type IbSplitDeps } from './split-others'
import { bookedNothingBetween, mergedParts, mergeMoves, pairsOf, strandsAnswers, touchedBy, type IbSplitPair } from './split-merge'
import { splitAnswerOn } from './splits'
import { withTickerLocks } from './ticker-locks'
import { IbSplitOthersError, type IbWriteAccept } from './write-errors'

/** One run of the ticker as the merge reads it: its parts, whether its latest cycle is ended and locked, the answers the merge moves and the parts after it. */
interface MergePlan { parts: IbParts; ended: boolean; moves: number[]; merged: IbParts }

async function endedOf(parts: IbParts, repos: IbSplitDeps['repos']): Promise<boolean> {
  const latest = parts.cycles.at(-1)
  return latest !== undefined && latestEnded(parts, await repos.ibSettleRepo.latestForCycle(parts.run.id, latest.id))
}

/** Every run of `runs` read as of the order day `target` (a run in `given` is not read again), with what the merge would do to it. Call inside the ticker's locks. */
async function planAll(runs: readonly IbRunRow[], deps: IbSplitDeps, target: ISODate, pair: IbSplitPair, given: { parts: IbParts; ended: boolean }[] = []): Promise<MergePlan[]> {
  return Promise.all(runs.map(async (r) => {
    const read = given.find((g) => g.parts.run.id === r.id)
    const parts = read?.parts ?? (await loadIbParts(r, deps.repos, target))
    const ended = read?.ended ?? (await endedOf(parts, deps.repos))
    const moves = mergeMoves(parts, pair, ended)
    return { parts, ended, moves, merged: mergedParts(parts, pair, moves) }
  }))
}

const laterDay = (pair: IbSplitPair): ISODate => (pair.ownerOn > pair.providerOn ? pair.ownerOn : pair.providerOn)
const earlierDay = (pair: IbSplitPair): ISODate => (pair.ownerOn < pair.providerOn ? pair.ownerOn : pair.providerOn)

/** The run has an answer dated `day` in its latest cycle (an answer of an earlier cycle is locked and says nothing about the latest). */
function answeredInLatest(parts: IbParts, day: ISODate): boolean {
  const latest = parts.cycles.at(-1)
  return latest !== undefined && day >= latest.startDate && splitAnswerOn(parts.corrections, day) !== null
}

/**
 * A run that counts for the pair (`countsOn` the pair's earlier day) whose merge moves a split or manual answer onto the provider's day, where
 * its latest cycle starts and the cycle before held shares: that answer would belong to the ended cycle (decision 7), whose end and whose next
 * pool are frozen.
 */
const movesOntoEndMorning = (p: MergePlan, pair: IbSplitPair): boolean => {
  const earlier = p.parts.cycles.at(-2)
  return countsOn(p.parts.run, earlierDay(pair)) && earlier !== undefined && p.parts.cycles.at(-1)!.startDate === pair.providerOn
    && p.parts.corrections.some((c) => p.moves.includes(c.id) && endsCycle(c)) && heldBefore(p.parts, earlier, pair.providerOn)
}

/**
 * A closed run that counts for the pair and whose answer the merge would move onto a day after its close date: its record would change. A run
 * with no answer to move is not caught here (it assumes the owner's split and is checked like a live run: if its books still pass without it,
 * the merge goes through, spec decision 6 and D3).
 */
const movesPastClose = (p: MergePlan, pair: IbSplitPair): boolean =>
  countsOn(p.parts.run, earlierDay(pair)) && p.moves.length > 0 && afterClose(p.parts.run, pair.providerOn)

/** The morning the run's latest cycle ends on with the booked entries alone (the cycle-end check's own reading, `endsCycleAfter`, an end or a block), null when it does not end or there is no cycle. */
function endMorningOf(parts: IbParts, horizon: ISODate): ISODate | null {
  const cycle = parts.cycles.at(-1)
  const end = cycle === undefined ? null : endsCycleAfter(parts, cycle, horizon, null)
  return end === null ? null : 'ends' in end ? end.ends.endsOn : end.blocked.endsOn
}

/** The booked entries of a counted run pass the books check and the cycle-end check with the merge, and its cycle ends on the same morning with and without it (no end either way, or the same morning). */
function checkedClean(p: MergePlan, pair: IbSplitPair, target: ISODate): boolean {
  const day = asOfDay(p.parts.run, target)
  const horizon = horizonOf(day, [laterDay(pair)])
  return holds(p.merged, day) && endMorningOf(p.parts, horizon) === endMorningOf(p.merged, horizon)
}

/**
 * The automatic merge after a provider's split `split` is recorded (`onRecorded`, not for a record that replaced an owner's split of the
 * same day), under the locks of every IB run on the ticker (`withTickerLocks`): it must never be called while a run lock is held, and no
 * path that holds one records a provider's split today. A pair is an owner's split `near` the provider's of the same ratio (`pairsOf`).
 * It merges, in one `mergeOwner` call (every live answer dated the owner's day of any run moves to the provider's day, an answer inside an
 * ended cycle stays, the owner's row is deleted), when every run the pair touches booked nothing between the two days, none has an answer
 * dated the provider's day in its latest cycle, no move would date an answer before the run's latest cycle and none would move a split or manual
 * answer onto the morning the cycle before ended on (`movesOntoEndMorning`); and every live touched run's booked entries pass
 * the books check and the cycle-end check with the merge and its cycle ends on the same morning with and without the merge (`endMorningOf`). Every run that counts for the pair
 * (`countsOn` its earlier day: a closed run up to its close date, read as of it) is checked so, and a closed run whose answer the merge would
 * move onto a day after its close date is not clean (`movesPastClose`); a closed run with no answer to move is checked like a live one (its books). A closed run that closed before the pair is not read; its answer moves unchecked.
 * Otherwise nothing is written and the owner decides (`asked`: every touched run's plan is blocked `split-merge`). `none` when no pair has
 * the provider's day, or when the owner's row was gone already.
 */
export function autoMergeSplit(deps: IbSplitDeps, split: NewPriceSplit): Promise<{ outcome: 'merged' | 'asked' | 'none'; pair: IbSplitPair | null }> {
  return withTickerLocks(split.ticker, [], deps.repos, async (onTicker) => {
    const pair = pairsOf(await deps.repos.priceSplitRepo.listForTicker(split.ticker)).find((p) => p.providerOn === split.effectiveOn)
    if (pair === undefined) return { outcome: 'none', pair: null }
    const target = orderDay(deps.now)
    const touched = (await planAll(onTicker, deps, target, pair)).filter((p) => touchedBy(p.parts, pair))
    const clean = touched.every((p) => !movesOntoEndMorning(p, pair) && bookedNothingBetween(p.parts, pair) && !answeredInLatest(p.parts, pair.providerOn) && !strandsAnswers(p.parts, pair, p.moves)
      && !movesPastClose(p, pair) && (!countsOn(p.parts.run, earlierDay(pair)) || checkedClean(p, pair, target)))
    if (!clean) return { outcome: 'asked', pair }
    const merged = await deps.repos.priceSplitRepo.mergeOwner(split.ticker, pair.ownerOn, pair.providerOn, touched.flatMap((p) => p.moves))
    return merged ? { outcome: 'merged', pair } : { outcome: 'none', pair: null }
  })
}

/**
 * The owner's decision about a pair (`ownerOn` is the owner's split's day): `{ action: 'apart' }` keeps the two splits apart (the pair is gone,
 * both count), `{ action: 'merge' }` merges them: every run's live answers dated the owner's day move to the provider's day and the owner's row
 * is deleted. Under every lock of the ticker. The pressing run keeps its own refusal codes (as the removal of an owner's split does: the
 * lock, `landing`, on the dates its merge writes, so `ib-cycle-closed` / `ib-before-start` for a move that would date its answer before its
 * latest cycle, and none for a run with nothing to move; then the books and the cycle-end check with the merge applied) and its cycle end
 * asks (409 `ib-cycle-ends`, `acceptCycleEnd`); another run that counts for the pair (`countsOn` its earlier day) and passes before the merge
 * and fails after it is `ib-split-in-use` (so is a counted closed run whose answer the merge would move past its close date, `movesPastClose`; one
 * with no answer to move is checked like a live run), one
 * whose cycle would end `ib-split-ends-other-run` (with the runs), a run whose merge would move a split or manual answer onto the morning
 * the cycle before ended on `ib-end-morning-closed` (before the other refusals), and one with a live answer on the owner's day and an answer on the
 * provider's day in its latest cycle makes the merge `ib-split-merge-conflict`. Another run of any status whose answer the merge would date before its own latest cycle is
 * `ib-split-in-use` too. A run held for a split the provider's day explains is released. 404 for a day with no split near it, 409
 * `ib-split-no-pair` when no pair has that owner's day.
 */
export function decideIbSplitMerge(
  run: IbRunRow, ownerOn: string, body: unknown, deps: IbSplitDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>,
): Promise<void> {
  const { repos } = deps
  const action = (body as { action?: unknown } | null | undefined)?.action
  return (async () => {
    if (!isIsoDate(ownerOn)) throw new IbNotFoundError()
    if (action !== 'merge' && action !== 'apart') throw new DomainError('invalid-body')
    if (!(await repos.priceSplitRepo.listForTicker(run.ticker)).some((s) => near(ownerOn, s.effectiveOn))) throw new IbNotFoundError()
    await withTickerLocks(run.ticker, [run.id], repos, async (onTicker) => {
      const { run: current, parts, target, ended } = await beginWrite(run, deps)
      refuseClosed(current)
      const pair = pairsOf(parts.priceSplits).find((p) => p.ownerOn === ownerOn)
      if (pair === undefined) throw new DomainError('ib-split-no-pair')
      if (action === 'apart') {
        if (!(await repos.priceSplitRepo.keepApart(current.ticker, ownerOn))) throw new DomainError('ib-split-no-pair')
        return
      }
      const plans = await planAll(onTicker, deps, target, pair, [{ parts, ended }])
      if (plans.some((p) => movesOntoEndMorning(p, pair))) throw new DomainError('ib-end-morning-closed')
      const conflict = plans.filter((p) => p.moves.length > 0 && answeredInLatest(p.parts, pair.providerOn)).map((p) => p.parts.run.id).sort((a, b) => a - b)
      if (conflict.length > 0) throw new IbSplitOthersError('ib-split-merge-conflict', conflict)
      const mine = plans.find((p) => p.parts.run.id === run.id)!
      const earlier = earlierDay(pair)
      // The lock (decision 14) on the dates the merge writes: where it moves this run's answers, from the owner's day to the provider's. A run
      // with nothing to move gets no date check: the merge only deletes the owner's row, which no cycle reads.
      if (mine.moves.length > 0) for (const day of [earlier, laterDay(pair)]) landing(parts, day, null, ended)
      const latest = parts.cycles.at(-1)!
      // The ones the owner clears on this run (`ib-settle-first`, `ib-split-answer-first`) wait until the other runs have been checked.
      const heldBack = refusedUntilSettled(() => checkWrite(parts, mine.merged, latest, earlier, target))
      const rest = plans.filter((p) => p.parts.run.id !== run.id)
      const others = rest.filter((p) => countsOn(p.parts.run, earlier))
      const mergedOf = (p: IbParts): IbParts => others.find((o) => o.parts.run.id === p.run.id)!.merged
      // Whatever its status, another run whose answer the merge would date before its own latest cycle is refused (a closed run is not checked otherwise),
      // and so is a counted closed run whose answer would move onto a day after its close date (`movesPastClose`); one with no answer to move is only checked.
      const broken = [...new Set([
        ...brokenBy(others.map((p) => p.parts), mergedOf, target, earlier),
        ...rest.filter((p) => strandsAnswers(p.parts, pair, p.moves)).map((p) => p.parts.run.id),
        ...others.filter((p) => movesPastClose(p, pair)).map((p) => p.parts.run.id),
      ])].sort((a, b) => a - b)
      if (broken.length > 0) throw new IbSplitOthersError('ib-split-in-use', broken)
      const ending = endedBy(others.map((p) => p.parts), mergedOf, target, laterDay(pair), earlier)
      if (ending.length > 0) throw new IbSplitOthersError('ib-split-ends-other-run', ending)
      if (heldBack !== null) throw heldBack
      // A run whose latest cycle is ended already (it has no move, `landing` would refuse one) writes nothing of its own and the merge does not end
      // its cycle: no cycle-end guard and no closing, so nothing is written into the ended cycle.
      const closing = ended ? undefined : guardCycleEnd(run, mine.merged, latest, horizonOf(target, [laterDay(pair)]), null, accept)
      const done = await repos.priceSplitRepo.mergeOwner(
        current.ticker, pair.ownerOn, pair.providerOn, plans.flatMap((p) => p.moves), closing === undefined ? undefined : { runId: run.id, closing },
      )
      if (!done) throw new DomainError('ib-split-no-pair')
      await releaseExplainedSiblings(plans.filter((p) => touchedBy(p.parts, pair)).map((p) => p.parts.run), deps, pair.providerOn)
      await endWrite(current, deps, target)
    })
  })()
}
