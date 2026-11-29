import { DomainError, type ISODate } from '@st/core'
import { MAX_SPLIT_PART, normalizeSplitRatio } from '@st/market-data'
import { normTicker } from '../../db/repos-bars'
import type { NewPriceSplit, PriceSplitRepo } from '../repo-types'
import { withRunLock } from '../run-lock'
import { checkWouldBe, parseNote, releaseSplitHold } from './corrections'
import { beginWrite, endWrite, IbNotFoundError, isIsoDate, NEW_ENTRY_ID } from './entry'
import { loadIbParts, type IbLoadRepos, type IbParts } from './load'
import type { NyNow } from './order-day'
import type { IbCorrectionRepo, IbRunRepo, IbRunRow, NewIbCorrection } from './repo-types'
import { isSplitAnswerOn, splitStates } from './splits'

export interface IbSplitDeps { repos: IbLoadRepos & { priceSplitRepo: PriceSplitRepo; ibRunRepo: IbRunRepo; ibCorrectionRepo: IbCorrectionRepo }; now: NyNow }

const isRatioPart = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_SPLIT_PART

/** The ratio comes back in lowest terms. */
function parseOwnerSplit(body: any, today: ISODate): { effectiveOn: ISODate; numerator: number; denominator: number; note: string | null } {
  const effectiveOn = body?.effectiveOn
  if (!isIsoDate(effectiveOn)) throw new DomainError('invalid-date')
  if (effectiveOn > today) throw new DomainError('correction-date-in-future')
  const ratio = isRatioPart(body.ratioNum) && isRatioPart(body.ratioDen) ? normalizeSplitRatio(body.ratioNum, body.ratioDen) : null
  if (ratio === null) throw new DomainError('invalid-ratio')
  return { effectiveOn, ...ratio, note: parseNote(body.note) }
}

/** Stores the answer to a split just recorded. When it cannot be stored the record is removed again and the insert's error is thrown on. */
async function insertAnswer(entry: NewIbCorrection, split: NewPriceSplit, repos: IbSplitDeps['repos']): Promise<number> {
  try {
    return await repos.ibCorrectionRepo.insert(entry)
  } catch (e) {
    await repos.priceSplitRepo.removeOwner(split.ticker, split.effectiveOn)
      .catch((undo) => console.error('owner split not removed after its correction could not be stored:', split.ticker, split.effectiveOn, String(undo)))
    throw e
  }
}

/**
 * Records the owner's split for the run's ticker and answers it for this run with a split correction: that correction's id, `applied` true.
 * A split, manual or no-split correction the run already has on that day stays its answer: no correction is added, that one's id comes back
 * and `applied` is false, because the ratio typed here does not reach the run's books until that answer is taken back.
 */
export function enterIbSplit(run: IbRunRow, body: unknown, deps: IbSplitDeps): Promise<{ id: number; applied: boolean }> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const { effectiveOn, numerator, denominator, note } = parseOwnerSplit(body, deps.now.today)
    if (parts.priceSplits.some((s) => s.effectiveOn === effectiveOn)) throw new DomainError('ib-split-recorded')
    const latest = parts.cycles.at(-1)!
    if (effectiveOn < latest.startDate) throw new DomainError('ib-cycle-closed')
    const split: NewPriceSplit = { ticker: current.ticker, effectiveOn, numerator, denominator }
    const entry: NewIbCorrection = {
      runId: run.id, kind: 'split', effectiveOn, ratioNum: numerator, ratioDen: denominator, shares: null, avgPrice: null, amountCents: null, note,
    }
    // The books are checked with the split recorded and answered, as they will be read after the writes.
    const recorded: IbParts = { ...parts, priceSplits: [...parts.priceSplits, { ...split, source: 'owner', recordedAt: '' }] }
    const answeredBy = splitStates(recorded, parts.corrections).find((s) => s.effectiveOn === effectiveOn)?.correctionId ?? null
    checkWouldBe(recorded, latest, answeredBy === null ? [...parts.corrections, { ...entry, id: NEW_ENTRY_ID, createdAt: '' }] : parts.corrections, target)
    // False when another writer recorded a split for that day after the parts were read.
    if (!(await deps.repos.priceSplitRepo.recordOwner(split))) throw new DomainError('ib-split-recorded')
    const id = answeredBy ?? (await insertAnswer(entry, split, deps.repos))
    await releaseSplitHold(current, deps)
    await endWrite(current, deps, target)
    return { id, applied: answeredBy === null }
  })
}

/** The run's latest cycle, the only one that assumes a split, with the split of `day` gone: its books must hold and it must not end before a later fill. */
function checkWithout(parts: IbParts, day: ISODate, target: ISODate): void {
  const cycle = parts.cycles.at(-1)
  if (cycle === undefined) return
  try {
    checkWouldBe({ ...parts, priceSplits: parts.priceSplits.filter((s) => s.effectiveOn !== day) }, cycle, parts.corrections, target)
  } catch (e) {
    throw e instanceof DomainError ? new DomainError('ib-split-in-use') : e
  }
}

/** Removes an owner's split that no IB run has answered. The other runs on the ticker are read without their lock. */
export function removeIbOwnerSplit(run: IbRunRow, effectiveOn: string, deps: IbSplitDeps): Promise<void> {
  const { repos } = deps
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const split = parts.priceSplits.find((s) => s.effectiveOn === effectiveOn)
    if (split === undefined) throw new IbNotFoundError()
    if (split.source !== 'owner') throw new DomainError('ib-split-not-removable')
    const ticker = normTicker(current.ticker)
    const others = (await repos.ibRunRepo.list()).filter((r) => r.id !== current.id && normTicker(r.ticker) === ticker)
    for (const corrections of [parts.corrections, ...(await Promise.all(others.map((r) => repos.ibCorrectionRepo.listForRun(r.id))))]) {
      if (corrections.some((c) => isSplitAnswerOn(c, effectiveOn))) throw new DomainError('ib-split-answered')
    }
    const live = others.filter((r) => r.status === 'active' || r.status === 'paused')
    for (const p of [parts, ...(await Promise.all(live.map((r) => loadIbParts(r, repos))))]) checkWithout(p, split.effectiveOn, target)
    if (!(await repos.priceSplitRepo.removeOwner(current.ticker, split.effectiveOn))) throw new DomainError('ib-split-not-removable')
    await endWrite(current, deps, target)
  })
}
