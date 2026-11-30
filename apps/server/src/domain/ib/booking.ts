import { DomainError, type ISODate } from '@st/core'
import { centsFromUsd, feeCents } from '@st/core/money'
import type { IbOrderKind } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { isInt32 } from '../vr/runs'
import { beginWrite, canReopen, checkWrite, endWrite, IbNotFoundError, isIsoDate, landing, usd, WOULD_BE_FILL_ID } from './entry'
import { cycleOfFill } from './entry-views'
import type { IbLoadRepos, IbParts } from './load'
import type { IbFillPatch, IbFillRow, IbRunRow } from './repo-types'
import type { IbReadDeps } from './runs'

export { IbNotFoundError }

const ORDER_KINDS: readonly IbOrderKind[] = ['main', 'average', 'ladder', 'quarter', 'take-profit', 'reverse-sell', 'reverse-buy']

export type ParsedFill = Omit<IbFillPatch, 'fee'> & { fee: number | null }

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
  return { side, shares, price, fee, filledOn: body.filledOn, orderKind: kind ?? null }
}

/** An absent fee is filled in at the fee rate of the cycle the fill lands in. */
export function withFee(p: ParsedFill, costPpm: number): IbFillPatch {
  const fee = p.fee ?? feeCents(p.price, p.shares, costPpm)
  if (!isInt32(fee)) throw new DomainError('invalid-fee')
  return { ...p, fee }
}

/**
 * The run with its fills as they would be stored after the write. Rows, not engine fills: the settled rule reads a fill's order kind and
 * date, so a typed fill that is not a take-profit fill already settles its day here and that day's assumed fills are gone.
 */
const withFills = (parts: IbParts, fills: IbFillRow[]): IbParts => ({ ...parts, fills })

/** A fill that is not stored yet, as its row will be: after every stored fill of its day and before every assumed one. */
const wouldBeRow = (runId: number, p: IbFillPatch): IbFillRow => ({ id: WOULD_BE_FILL_ID, runId, ...p, source: 'manual', orderPrice: null, createdAt: '' })

/** A typed fill that is not a take-profit fill settles its day. Written after the fill: were the mark to fail, the fill still settles the day. */
async function markSettled(runId: number, p: IbFillPatch, deps: IbReadDeps): Promise<void> {
  if (p.orderKind !== 'take-profit') await deps.repos.ibSettledDayRepo.mark(runId, p.filledOn, 'fill')
}

/** Plan call 11. Removes the latest cycle row when it has no fills and no corrections and an earlier cycle exists; false when it cannot. */
export async function reopenEarlier(parts: IbParts, repos: Pick<IbLoadRepos, 'ibCycleRepo'>): Promise<boolean> {
  if (!canReopen(parts)) return false
  await repos.ibCycleRepo.deleteById(parts.run.id, parts.cycles.at(-1)!.id)
  return true
}

async function removeLatest(parts: IbParts, deps: IbReadDeps): Promise<void> {
  if (!(await reopenEarlier(parts, deps.repos))) throw new DomainError('ib-cycle-closed')
}

export function addIbFill(run: IbRunRow, body: unknown, deps: IbReadDeps): Promise<number> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const parsed = parseIbFill(body, deps.now.today)
    const { cycle, reopen, after } = landing(parts, parsed.filledOn, null)
    const patch = withFee(parsed, cycle.costPpm)
    checkWrite(after, withFills(after, [...after.fills, wouldBeRow(run.id, patch)]), cycle, patch.filledOn, target)
    if (reopen) await removeLatest(parts, deps)
    const id = await deps.repos.ibFillRepo.insert({ runId: run.id, ...patch, source: 'manual', orderPrice: null })
    await markSettled(run.id, patch, deps)
    await endWrite(current, deps, target)
    return id
  })
}

/** An edit that moves a fill is a write on the earlier of its two days. The fill keeps its id, so it keeps its place among the stored fills. */
export function editIbFill(run: IbRunRow, fillId: number, body: unknown, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    const stored = parts.fills.find((f) => f.id === fillId)
    if (stored === undefined) throw new IbNotFoundError()
    const parsed = parseIbFill(body, deps.now.today)
    const { cycle, reopen, after } = landing(parts, parsed.filledOn, cycleOfFill(parts.cycles, fillId))
    const patch = withFee(parsed, cycle.costPpm)
    const day = patch.filledOn < stored.filledOn ? patch.filledOn : stored.filledOn
    checkWrite(after, withFills(after, after.fills.map((f) => (f.id === fillId ? { ...f, ...patch } : f))), cycle, day, target)
    if (reopen) await removeLatest(parts, deps)
    await deps.repos.ibFillRepo.update(run.id, fillId, patch)
    await markSettled(run.id, patch, deps)
    await endWrite(current, deps, target)
  })
}

/** A delete marks nothing and removes no mark: a day a typed fill settled stays settled. */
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
