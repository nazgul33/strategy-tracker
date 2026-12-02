import { DomainError, type ISODate } from '@st/core'
import { centsFromUsd, feeCents } from '@st/core/money'
import type { IbDayPlace, IbOrderKind } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { isInt32 } from '../vr/runs'
import { beginWrite, canReopen, checkWrite, endWrite, IbNotFoundError, isIsoDate, landing, usd, WOULD_BE_FILL_ID, wouldBeFills } from './entry'
import { cycleOfFill } from './entry-views'
import { placeOfFill } from './fill-place'
import type { IbLoadRepos, IbParts } from './load'
import type { IbFillPatch, IbFillRow, IbRunRow, NewIbFill } from './repo-types'
import type { IbReadDeps } from './runs'

export { IbNotFoundError }

const ORDER_KINDS: readonly IbOrderKind[] = ['main', 'average', 'ladder', 'quarter', 'take-profit', 'reverse-sell', 'reverse-buy']

/** `afterClose`: the body's box, undefined when the body does not have it. */
export type ParsedFill = Omit<IbFillPatch, 'fee' | 'dayPart'> & { fee: number | null; afterClose: boolean | undefined }

export function parseIbFill(body: any, today: ISODate): ParsedFill {
  const side = body?.side
  if (side !== 'buy' && side !== 'sell') throw new DomainError('invalid-side')
  const shares = body?.shares
  if (!isInt32(shares) || shares <= 0) throw new DomainError('invalid-shares')
  const price = usd(body?.price, 'invalid-price')
  if (price <= 0n) throw new DomainError('invalid-price')
  let fee: number | null = null
  if (body?.fee !== undefined && body.fee !== null) {
    const v = usd(body.fee, 'invalid-fee')
    if (v < 0n) throw new DomainError('invalid-fee')
    fee = centsFromUsd(v)
    if (!isInt32(fee)) throw new DomainError('invalid-fee')
  }
  if (!isIsoDate(body?.filledOn)) throw new DomainError('invalid-date')
  const kind = body?.orderKind
  if (kind !== undefined && kind !== null && !ORDER_KINDS.includes(kind)) throw new DomainError('invalid-order-kind')
  if (body.filledOn > today) throw new DomainError('fill-date-in-future')
  const afterClose = body.afterClose
  if (afterClose !== undefined && typeof afterClose !== 'boolean') throw new DomainError('invalid-body')
  return { side, shares, price, fee, filledOn: body.filledOn, orderKind: kind ?? null, afterClose }
}

/** An absent fee is filled in at the fee rate of the cycle the fill lands in. */
export function withFee(p: ParsedFill, costPpm: number): Omit<IbFillPatch, 'dayPart'> {
  const { afterClose: _afterClose, ...rest } = p
  const fee = p.fee ?? feeCents(p.price, p.shares, costPpm)
  if (!isInt32(fee)) throw new DomainError('invalid-fee')
  return { ...rest, fee }
}

/**
 * The run with its fills as they would be stored after the write. Rows, not engine fills: the settled rule reads a fill's order kind and
 * date, so a typed fill that is not a take-profit fill settles its day here and that day's assumed fills are gone, and the day of a fill
 * that is moved or deleted is assumed again.
 */
const withFills = (parts: IbParts, fills: IbFillRow[]): IbParts => ({ ...parts, fills })

/** A fill that is not stored yet, as its row will be: after every stored fill of its day and before every assumed one. */
const wouldBeRow = (runId: number, p: IbFillPatch & { dayPart: IbDayPlace }, origin: Pick<FillOrigin, 'source' | 'orderPrice'>): IbFillRow =>
  ({ id: WOULD_BE_FILL_ID, runId, ...p, source: origin.source, orderPrice: origin.orderPrice, createdAt: '' })

/** Plan call 11. Removes the latest cycle row when it has no fills and no corrections and an earlier cycle exists; false when it cannot. */
export async function reopenEarlier(parts: IbParts, repos: Pick<IbLoadRepos, 'ibCycleRepo'>): Promise<boolean> {
  if (!canReopen(parts)) return false
  await repos.ibCycleRepo.deleteById(parts.run.id, parts.cycles.at(-1)!.id)
  return true
}

async function removeLatest(parts: IbParts, deps: IbReadDeps): Promise<void> {
  if (!(await reopenEarlier(parts, deps.repos))) throw new DomainError('ib-cycle-closed')
}

export interface FillOrigin {
  source: 'manual' | 'capture'
  orderPrice: bigint | null
  /** The place the assumption gave the order the fill answers, when it was assumed filled (`placeOfFill`'s `judged`). */
  judged?: IbDayPlace | null
  /** Stores the fill in place of a plain insert. Null: nothing was stored. */
  store?: (fill: NewIbFill) => Promise<number | null>
}

/**
 * A fill booked under the write rule: every check of a typed fill, then the store. The caller holds the run lock (it is not re-entrant).
 * Null when `origin.store` stored nothing; nothing else is written then. When the fill belongs in the previous cycle the empty latest cycle
 * is removed before the store, so a caller with a `store` that can answer null must have established, under the same lock hold, that it
 * will store (a waiting row was read as waiting): otherwise a cycle row could be removed for a fill that was never stored.
 */
export async function bookIbFillLocked(run: IbRunRow, body: unknown, origin: FillOrigin, deps: IbReadDeps): Promise<number | null> {
  const { run: current, parts, target } = await beginWrite(run, deps)
  const parsed = parseIbFill(body, deps.now.today)
  const { cycle, reopen, after } = landing(parts, parsed.filledOn, null)
  const patch = { ...withFee(parsed, cycle.costPpm), dayPart: placeOfFill({ orderKind: parsed.orderKind, takeProfitType: current.takeProfitType, afterClose: parsed.afterClose ?? false, judged: origin.judged }) }
  checkWrite(after, withFills(after, [...after.fills, wouldBeRow(run.id, patch, origin)]), cycle, patch.filledOn, target)
  if (reopen) await removeLatest(parts, deps)
  const fill: NewIbFill = { runId: run.id, ...patch, source: origin.source, orderPrice: origin.orderPrice }
  const id = origin.store === undefined ? await deps.repos.ibFillRepo.insert(fill) : await origin.store(fill)
  if (id === null) return null
  await endWrite(current, deps, target)
  return id
}

/**
 * Several fills of one day booked as one write: each read as a typed fill, all checked together (`checkWrite` over every would-be fill, as
 * `settleByHand` checks a day) and stored by `store` in the order given, or nothing. The caller holds the run lock and must have established
 * under that hold that `store` will store (see `bookIbFillLocked`). Null when `store` stored nothing. Every fill must carry the same date.
 */
export async function bookIbFillsLocked(
  run: IbRunRow, fills: { body: unknown; orderPrice: bigint | null; judged?: IbDayPlace | null }[], origin: { source: 'manual' | 'capture'; store: (fills: NewIbFill[]) => Promise<number[] | null> }, deps: IbReadDeps,
): Promise<number[] | null> {
  const { run: current, parts, target } = await beginWrite(run, deps)
  const parsed = fills.map((f) => parseIbFill(f.body, deps.now.today))
  const day = parsed[0]?.filledOn
  if (day === undefined || parsed.some((p) => p.filledOn !== day)) throw new DomainError('invalid-date')
  const { cycle, reopen, after } = landing(parts, day, null)
  const rows = parsed.map((p, n): NewIbFill => ({
    runId: run.id, ...withFee(p, cycle.costPpm), source: origin.source, orderPrice: fills[n]!.orderPrice,
    dayPart: placeOfFill({ orderKind: p.orderKind, takeProfitType: current.takeProfitType, afterClose: p.afterClose ?? false, judged: fills[n]!.judged }),
  }))
  checkWrite(after, withFills(after, [...after.fills, ...wouldBeFills(rows)]), cycle, day, target)
  if (reopen) await removeLatest(parts, deps)
  const ids = await origin.store(rows)
  if (ids === null) return null
  await endWrite(current, deps, target)
  return ids
}

export function addIbFill(run: IbRunRow, body: unknown, deps: IbReadDeps): Promise<number> {
  return withRunLock(run.id, async () => (await bookIbFillLocked(run, body, { source: 'manual', orderPrice: null }, deps))!)
}

const TAKE_PROFIT = 'take-profit'

/**
 * The place of an edited fill: the stored one stays, unless the body has the box (`afterClose`) or the edit changes the kind to or from
 * take-profit, in which case the place is worked out as for a typed fill.
 */
function editedPlace(stored: IbFillRow, parsed: ParsedFill, run: Pick<IbRunRow, 'takeProfitType'>): IbDayPlace {
  const kindMoved = (stored.orderKind === TAKE_PROFIT) !== (parsed.orderKind === TAKE_PROFIT)
  if (parsed.afterClose === undefined && !kindMoved) return stored.dayPart
  return placeOfFill({ orderKind: parsed.orderKind, takeProfitType: run.takeProfitType, afterClose: parsed.afterClose ?? false })
}

/** An edit that moves a fill is a write on the earlier of its two days. The fill keeps its id, so it keeps its place among the stored fills. */
export function editIbFill(run: IbRunRow, fillId: number, body: unknown, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const stored = parts.fills.find((f) => f.id === fillId)
    if (stored === undefined) throw new IbNotFoundError()
    const parsed = parseIbFill(body, deps.now.today)
    const { cycle, reopen, after } = landing(parts, parsed.filledOn, cycleOfFill(parts.cycles, fillId))
    const patch = { ...withFee(parsed, cycle.costPpm), dayPart: editedPlace(stored, parsed, current) }
    const day = patch.filledOn < stored.filledOn ? patch.filledOn : stored.filledOn
    checkWrite(after, withFills(after, after.fills.map((f) => (f.id === fillId ? { ...f, ...patch } : f))), cycle, day, target)
    if (reopen) await removeLatest(parts, deps)
    await deps.repos.ibFillRepo.update(run.id, fillId, patch)
    await endWrite(current, deps, target)
  })
}

/** A typed fill writes no mark: its day is settled only while the fill is there, so deleting the last one brings the day's assumption back. */
export function deleteIbFill(run: IbRunRow, fillId: number, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const stored = parts.fills.find((f) => f.id === fillId)
    if (stored === undefined) throw new IbNotFoundError()
    const { cycle, reopen, after } = landing(parts, null, cycleOfFill(parts.cycles, fillId))
    checkWrite(after, withFills(after, after.fills.filter((f) => f.id !== fillId)), cycle, stored.filledOn, target)
    if (reopen) await removeLatest(parts, deps)
    await deps.repos.ibFillRepo.deleteById(run.id, fillId)
    await endWrite(current, deps, target)
  })
}
