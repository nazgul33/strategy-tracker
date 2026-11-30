import { DomainError, type ISODate } from '@st/core'
import { centsFromUsd, feeCents } from '@st/core/money'
import type { IbFill, IbOrderKind } from '@st/strategies/infinite-buying'
import { withRunLock } from '../run-lock'
import { isInt32 } from '../vr/runs'
import { beginWrite, canReopen, checkBooks, checkCycleEnd, endWrite, IbNotFoundError, isIsoDate, landing, NEW_ENTRY_ID, usd } from './entry'
import { cycleOfFill } from './entry-views'
import { bookedSliceOf, type IbLoadRepos, type IbParts } from './load'
import type { IbFillPatch, IbRunRow } from './repo-types'
import type { IbReadDeps } from './runs'

export { IbNotFoundError }

const ORDER_KINDS: readonly IbOrderKind[] = ['main', 'average', 'ladder', 'quarter', 'take-profit', 'reverse-sell', 'reverse-buy']

type ParsedFill = Omit<IbFillPatch, 'fee'> & { fee: number | null }

function parseIbFill(body: any, today: ISODate): ParsedFill {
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
function withFee(p: ParsedFill, costPpm: number): IbFillPatch {
  const fee = p.fee ?? feeCents(p.price, p.shares, costPpm)
  if (!isInt32(fee)) throw new DomainError('invalid-fee')
  return { ...p, fee }
}

const engineFill = (id: number, p: IbFillPatch): IbFill => ({ id, side: p.side, shares: p.shares, price: p.price, feeCents: p.fee, filledOn: p.filledOn })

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
    const slice = bookedSliceOf(after, cycle)
    const patch = withFee(parsed, cycle.costPpm)
    const fills = [...slice.fills, engineFill(NEW_ENTRY_ID, patch)]
    checkBooks(slice, fills, slice.corrections)
    checkCycleEnd(slice, fills, slice.corrections, target)
    if (reopen) await removeLatest(parts, deps)
    const id = await deps.repos.ibFillRepo.insert({ runId: run.id, ...patch, source: 'manual', orderPrice: null })
    await endWrite(current, deps, target)
    return id
  })
}

export function editIbFill(run: IbRunRow, fillId: number, body: unknown, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    if (!parts.fills.some((f) => f.id === fillId)) throw new IbNotFoundError()
    const parsed = parseIbFill(body, deps.now.today)
    const { cycle, reopen, after } = landing(parts, parsed.filledOn, cycleOfFill(parts.cycles, fillId))
    const slice = bookedSliceOf(after, cycle)
    const patch = withFee(parsed, cycle.costPpm)
    const fills = slice.fills.map((f) => (f.id === fillId ? engineFill(fillId, patch) : f))
    checkBooks(slice, fills, slice.corrections)
    checkCycleEnd(slice, fills, slice.corrections, target)
    if (reopen) await removeLatest(parts, deps)
    await deps.repos.ibFillRepo.update(run.id, fillId, patch)
    await endWrite(current, deps, target)
  })
}

export function deleteIbFill(run: IbRunRow, fillId: number, deps: IbReadDeps): Promise<void> {
  return withRunLock(run.id, async () => {
    const { run: current, parts, target } = await beginWrite(run, deps)
    if (!parts.fills.some((f) => f.id === fillId)) throw new IbNotFoundError()
    const { cycle, reopen, after } = landing(parts, null, cycleOfFill(parts.cycles, fillId))
    const slice = bookedSliceOf(after, cycle)
    const fills = slice.fills.filter((f) => f.id !== fillId)
    checkBooks(slice, fills, slice.corrections)
    checkCycleEnd(slice, fills, slice.corrections, target)
    if (reopen) await removeLatest(parts, deps)
    await deps.repos.ibFillRepo.deleteById(run.id, fillId)
    await endWrite(current, deps, target)
  })
}
