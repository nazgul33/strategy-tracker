import { DomainError, type ISODate } from '@st/core'
import type { PriceSplitRow } from '../repo-types'
import { near } from '../split-calendar'
import { refuseClosed } from './closed'
import { guardCycleEnd, horizonOf } from './cycle-end'
import { beginWrite, checkWrite, endWrite, IbNotFoundError, landing } from './entry'
import type { IbParts } from './load'
import type { IbRunRow } from './repo-types'
import { brokenBy, endedBy, partsOn, refusedUntilSettled, type IbSplitDeps } from './split-others'
import { isSplitAnswerOn } from './splits'
import { withTickerLocks } from './ticker-locks'
import { IbSplitOthersError, type IbWriteAccept } from './write-errors'

/**
 * The removing run's own events of the removed split close as `gone`, the closed ones too: a closed event of a recorded split that has no record
 * any more is what stops a run that counted it, and he is not stopped for what he removes here.
 */
async function closeOwnEvents(repos: IbSplitDeps['repos'], run: IbRunRow, day: ISODate, at: number): Promise<void> {
  if ((await repos.priceSplitRepo.listForTicker(run.ticker)).some((s) => near(s.effectiveOn, day))) return
  for (const e of await repos.splitEventRepo.listForRun(run.id)) {
    if ((e.found === 'recorded' || e.found === 'removed') && near(e.effectiveOn, day)) {
      await repos.splitEventRepo.close(run.id, e.effectiveOn, { closedBy: 'gone', at })
    }
  }
}

/**
 * Removes an owner's split that no IB run has answered. Every IB run on the ticker is locked (`withTickerLocks`) and the other live runs are
 * read under their locks. The removing run keeps its own refusal codes, as the entering run does. A removal that ends this run's cycle (the
 * split's end was the only thing it waited on) asks first, as every write that ends a cycle does: 409 `ib-cycle-ends` unless `acceptCycleEnd`
 * is true, and the split's removal and the closing are stored in one transaction. Another live run that passes before the removal and fails
 * after it is refused (`ib-split-in-use`, naming it), and so is one whose cycle would end (`ib-split-ends-other-run`): the owner cannot accept
 * that for a run that is not the one removing.
 */
export function removeIbOwnerSplit(run: IbRunRow, effectiveOn: string, deps: IbSplitDeps, accept?: Pick<IbWriteAccept, 'acceptCycleEnd'>): Promise<void> {
  const { repos } = deps
  return withTickerLocks(run.ticker, [run.id], repos, async (onTicker) => {
    const { run: current, parts, target, ended } = await beginWrite(run, deps)
    refuseClosed(current)
    const split = parts.priceSplits.find((s) => s.effectiveOn === effectiveOn)
    if (split === undefined) throw new IbNotFoundError()
    // The lock (decision 14): a split dated before the run's first cycle is `ib-before-start`, one in an ended cycle or before the latest
    // cycle's start `ib-cycle-closed`. It comes before the write's own rules.
    const latest = landing(parts, split.effectiveOn, null, ended)
    if (split.source !== 'owner') throw new DomainError('ib-split-not-removable')
    const others = onTicker.filter((r) => r.id !== run.id)
    for (const corrections of [parts.corrections, ...(await Promise.all(others.map((r) => repos.ibCorrectionRepo.listForRun(r.id))))]) {
      if (corrections.some((c) => isSplitAnswerOn(c, effectiveOn))) throw new DomainError('ib-split-answered')
    }
    const without = (splits: PriceSplitRow[]): PriceSplitRow[] => splits.filter((s) => s.effectiveOn !== split.effectiveOn)
    // The removing run is checked as a write of the split's day, like the entering one: its own refusal codes, and the ones the owner clears
    // on this run (`ib-settle-first`, `ib-split-answer-first`) wait until the other runs have been checked.
    const then: IbParts = { ...parts, priceSplits: without(parts.priceSplits) }
    const heldBack = refusedUntilSettled(() => checkWrite(parts, then, latest, split.effectiveOn, target))
    const counted = await partsOn(others, repos, target, split.effectiveOn)
    const change = (p: IbParts): IbParts => ({ ...p, priceSplits: without(p.priceSplits) })
    const broken = brokenBy(counted, change, target, split.effectiveOn)
    if (broken.length > 0) throw new IbSplitOthersError('ib-split-in-use', broken)
    const ending = endedBy(counted, change, target, split.effectiveOn)
    if (ending.length > 0) throw new IbSplitOthersError('ib-split-ends-other-run', ending)
    if (heldBack !== null) throw heldBack
    // With no unanswered split left, the books may now find the cycle ended: the owner accepts that, or nothing is removed.
    const closing = guardCycleEnd(run, then, latest, horizonOf(target, [split.effectiveOn]), null, accept)
    const removed = await repos.priceSplitRepo.removeOwner(current.ticker, split.effectiveOn, closing === undefined ? undefined : { runId: run.id, closing })
    if (!removed) throw new DomainError('ib-split-not-removable')
    await closeOwnEvents(repos, current, split.effectiveOn, deps.now.at)
    await endWrite(current, deps, target)
  })
}
