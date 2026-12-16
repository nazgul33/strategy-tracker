import { DomainError, isIsoDate, type ISODate } from '@st/core'
import { centsFromUsd, feeCents, parseUsd } from '@st/core/money'
import { vrBooks, type VrCashKind, type VrCashMove, type VrFill, type VrSplit } from '@st/strategies/value-rebalancing'
import type { SplitHoldRepos } from '../run-split-hold'
import { withRunLock } from '../run-lock'
import { vrSplitGate } from '../split-gate'
import { isInt32 } from '../int32'
import type { VrCashMoveRow, VrCashPatch, VrFillPatch, VrRepos, VrRunRow } from './repo-types'
import { requireOpenVrRunNow, VrNotFoundError } from './closed'
import { vrSplitsOf } from './split-read'
import { parseOrderPriceField } from './order-price-field'
import { withVrIdempotency } from './idempotency'

export { VrNotFoundError }

/** What the date, gate, share and books checks of a fill read. */
export interface VrCheckDeps {
  repos: Pick<VrRepos, 'vrFillRepo' | 'vrCashRepo'> & SplitHoldRepos
  today: ISODate
}

export interface VrBookingDeps extends VrCheckDeps {
  repos: VrCheckDeps['repos'] & Pick<VrRepos, 'vrRunRepo' | 'vrIdempotencyRepo'>
}

const MAX_NOTE = 255
const MIN_DATE = '1970-01-01'
const CASH_KINDS: readonly VrCashKind[] = ['open', 'deposit', 'withdraw', 'adjust']

function usd(v: unknown, code: string): bigint {
  if (typeof v !== 'string') throw new DomainError(code)
  try {
    return parseUsd(v)
  } catch {
    throw new DomainError(code)
  }
}

export function parseVrFillBody(body: any, costPpm: number): VrFillPatch {
  const side = body?.side
  if (side !== 'buy' && side !== 'sell') throw new DomainError('invalid-side')
  const shares = body?.shares
  if (!isInt32(shares) || shares <= 0) throw new DomainError('invalid-shares')
  const price = usd(body?.price, 'invalid-price')
  if (price <= 0n || price > BigInt(Number.MAX_SAFE_INTEGER)) throw new DomainError('invalid-price')
  let fee: number
  if (body?.fee === undefined || body.fee === null) fee = feeCents(price, shares, costPpm)
  else {
    const v = usd(body.fee, 'invalid-fee')
    if (v < 0n) throw new DomainError('invalid-fee')
    fee = centsFromUsd(v)
  }
  if (!isInt32(fee)) throw new DomainError('invalid-fee')
  if (!isIsoDate(body?.filledOn) || body.filledOn < MIN_DATE) throw new DomainError('invalid-date')
  const orderPrice = parseOrderPriceField(body?.orderPrice)
  return { side, shares, price, fee, filledOn: body.filledOn, ...(orderPrice === undefined ? {} : { orderPrice }) }
}

const engineFills = (rows: readonly VrFillPatch[]): VrFill[] => rows.map((f) => ({ side: f.side, shares: f.shares, price: f.price, feeCents: f.fee, filledOn: f.filledOn }))

/** The shares must not go below 0, read through the run's answers: the balance an answer sets plus the fills dated on or after its day. */
function checkTotal(rows: readonly VrFillPatch[], splits: readonly VrSplit[]): void {
  try {
    // The share count does not depend on price or fee, so the sign is read with them zeroed: an unsafe cost cannot hide an oversell.
    const unpriced = rows.map((f) => ({ ...f, price: 1n, fee: 0 }))
    if (vrBooks(engineFills(unpriced), [], splits).shares < 0) throw new DomainError('vr-negative-shares')
    vrBooks(engineFills(rows), [], splits)
  } catch (e) {
    if (e instanceof RangeError) throw new DomainError('vr-too-large')
    throw e
  }
}

/** The books of the would-be entries must stay inside the safe integer range, or every read of the run would answer 500. */
function checkBooks(fills: readonly VrFillPatch[], moves: VrCashMove[], splits: readonly VrSplit[]): void {
  try {
    vrBooks(engineFills(fills), moves, splits)
  } catch (e) {
    if (e instanceof RangeError) throw new DomainError('vr-too-large')
    throw e
  }
}

export function checkFillDate(patch: VrFillPatch, deps: VrCheckDeps): void {
  if (patch.filledOn > deps.today) throw new DomainError('fill-date-in-future')
}

/** The split gate of a write that touches fills dated `dates`; answers the splits the run's answers make, for the books the write is checked against. */
export const vrFillSetSplits = async (run: VrRunRow, dates: ISODate[], deps: VrCheckDeps, opts: { held?: boolean } = {}): Promise<VrSplit[]> =>
  vrSplitsOf(await vrSplitGate(deps.repos, run, dates, deps.today, opts))

/** A cash move is money and is never gated; its books are read through the answers as the run's page reads them. */
const splitsOf = async (run: VrRunRow, deps: VrCheckDeps): Promise<VrSplit[]> => vrSplitsOf(await deps.repos.runSplitRepo.listForRun(run.id))

/** The date, split gate, share and books checks a new fill gets; `replacesFillId` is a booked fill the new one takes the place of. Call inside the run lock. */
export async function checkNewVrFill(run: VrRunRow, patch: VrFillPatch, deps: VrCheckDeps, replacesFillId?: number): Promise<void> {
  checkFillDate(patch, deps)
  const splits = await vrFillSetSplits(run, [patch.filledOn], deps)
  const rows = [...(await deps.repos.vrFillRepo.listForRun(run.id)).filter((f) => f.id !== replacesFillId), patch]
  checkTotal(rows, splits)
  checkBooks(rows, await deps.repos.vrCashRepo.listForRun(run.id), splits)
}

/** The split gate (for the days `dates`), shares and books checks of the whole set of fills a write leaves. Call inside the run lock. */
export async function checkVrFillSet(run: VrRunRow, rows: readonly VrFillPatch[], dates: ISODate[], deps: VrCheckDeps): Promise<void> {
  const splits = await vrFillSetSplits(run, dates, deps)
  checkVrFillTotals(rows, await deps.repos.vrCashRepo.listForRun(run.id), splits)
}

/** The shares and size checks of a set of fills, read through the splits: `vr-negative-shares`, `vr-too-large`. */
export function checkVrFillTotals(rows: readonly VrFillPatch[], moves: VrCashMove[], splits: readonly VrSplit[]): void {
  checkTotal(rows, splits)
  checkBooks(rows, moves, splits)
}

/** `idemKey` is the checked `Idempotency-Key` header: a replay of a key the run has seen answers the stored id and books nothing. */
export async function addVrFill(routeRun: VrRunRow, body: unknown, deps: VrBookingDeps, idemKey?: string): Promise<number> {
  return withRunLock(routeRun.id, async () => {
    const run = await requireOpenVrRunNow(deps.repos.vrRunRepo, routeRun.id)
    const patch = parseVrFillBody(body, run.costPpm)
    return withVrIdempotency(run, idemKey, 'fill', body, async (idem) => {
      await checkNewVrFill(run, patch, deps)
      return deps.repos.vrFillRepo.insert({ runId: run.id, ...patch, source: 'manual' }, idem)
    }, deps)
  })
}

export async function editVrFill(routeRun: VrRunRow, fillId: number, body: unknown, deps: VrBookingDeps): Promise<void> {
  await withRunLock(routeRun.id, async () => {
    const run = await requireOpenVrRunNow(deps.repos.vrRunRepo, routeRun.id)
    const old = await deps.repos.vrFillRepo.get(run.id, fillId)
    if (!old) throw new VrNotFoundError()
    const patch = parseVrFillBody(body, run.costPpm)
    checkFillDate(patch, deps)
    const splits = await vrFillSetSplits(run, [old.filledOn, patch.filledOn], deps)
    const rows = (await deps.repos.vrFillRepo.listForRun(run.id)).map((f) => (f.id === fillId ? patch : f))
    checkTotal(rows, splits)
    checkBooks(rows, await deps.repos.vrCashRepo.listForRun(run.id), splits)
    await deps.repos.vrFillRepo.update(run.id, fillId, patch)
  })
}

export async function deleteVrFill(routeRun: VrRunRow, fillId: number, deps: VrBookingDeps): Promise<void> {
  await withRunLock(routeRun.id, async () => {
    const run = await requireOpenVrRunNow(deps.repos.vrRunRepo, routeRun.id)
    const old = await deps.repos.vrFillRepo.get(run.id, fillId)
    if (!old) throw new VrNotFoundError()
    // A held run may delete: it is how the owner clears the fills an answer waits on; only an answer refuses.
    const splits = await vrFillSetSplits(run, [old.filledOn], deps, { held: false })
    const rows = (await deps.repos.vrFillRepo.listForRun(run.id)).filter((f) => f.id !== fillId)
    checkTotal(rows, splits)
    checkBooks(rows, await deps.repos.vrCashRepo.listForRun(run.id), splits)
    await deps.repos.vrFillRepo.deleteById(run.id, fillId)
  })
}

function parseCashFields(kind: VrCashKind, body: any, deps: VrCheckDeps): VrCashPatch {
  const amount = body?.amountCents
  const signOk = kind === 'withdraw' ? (amount as number) < 0 : kind === 'adjust' ? amount !== 0 : (amount as number) > 0
  if (!isInt32(amount) || !signOk) throw new DomainError('invalid-amount')
  if (!isIsoDate(body?.movedOn) || body.movedOn < MIN_DATE) throw new DomainError('invalid-date')
  if (body.movedOn > deps.today) throw new DomainError('cash-date-in-future')
  const note = body?.note
  if (note !== undefined && note !== null && (typeof note !== 'string' || note.length > MAX_NOTE)) throw new DomainError('invalid-note')
  return { amountCents: amount, movedOn: body.movedOn, note: note === undefined || note === null || note === '' ? null : note }
}

/** `idemKey` as in `addVrFill`. */
export async function addVrCash(routeRun: VrRunRow, body: unknown, deps: VrBookingDeps, idemKey?: string): Promise<number> {
  return withRunLock(routeRun.id, async () => {
    const run = await requireOpenVrRunNow(deps.repos.vrRunRepo, routeRun.id)
    const kind = (body as any)?.kind
    if (!CASH_KINDS.includes(kind)) throw new DomainError('invalid-kind')
    const patch = parseCashFields(kind, body, deps)
    if (kind === 'open') throw new DomainError('vr-open-required')
    return withVrIdempotency(run, idemKey, 'cash', body, async (idem) => {
      checkBooks(await deps.repos.vrFillRepo.listForRun(run.id), [...(await deps.repos.vrCashRepo.listForRun(run.id)), { kind, ...patch }], await splitsOf(run, deps))
      return deps.repos.vrCashRepo.insert({ runId: run.id, kind, ...patch, cycleId: null }, idem)
    }, deps)
  })
}

export async function editVrCash(routeRun: VrRunRow, cashId: number, body: unknown, deps: VrBookingDeps): Promise<void> {
  await withRunLock(routeRun.id, async () => {
    const run = await requireOpenVrRunNow(deps.repos.vrRunRepo, routeRun.id)
    const move: VrCashMoveRow | null = await deps.repos.vrCashRepo.get(run.id, cashId)
    if (!move) throw new VrNotFoundError()
    const patch = parseCashFields(move.kind, body, deps)
    const moves = await deps.repos.vrCashRepo.listForRun(run.id)
    checkBooks(await deps.repos.vrFillRepo.listForRun(run.id), moves.map((m) => (m.id === cashId ? { kind: m.kind, ...patch } : m)), await splitsOf(run, deps))
    await deps.repos.vrCashRepo.update(run.id, cashId, patch)
  })
}

export async function deleteVrCash(routeRun: VrRunRow, cashId: number, deps: VrBookingDeps): Promise<void> {
  await withRunLock(routeRun.id, async () => {
    const run = await requireOpenVrRunNow(deps.repos.vrRunRepo, routeRun.id)
    const move = await deps.repos.vrCashRepo.get(run.id, cashId)
    if (!move) throw new VrNotFoundError()
    if (move.kind === 'open') throw new DomainError('vr-open-required')
    const moves = (await deps.repos.vrCashRepo.listForRun(run.id)).filter((m) => m.id !== cashId)
    checkBooks(await deps.repos.vrFillRepo.listForRun(run.id), moves, await splitsOf(run, deps))
    await deps.repos.vrCashRepo.deleteById(run.id, cashId)
  })
}
