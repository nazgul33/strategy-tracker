import { describe, expect, test } from 'bun:test'
import { DomainError, emptyState, parseUsd } from '@st/core'
import { feeCents } from '@st/core/money'
import type { RawFill } from '@st/ingest'
import { confirmMrPendingFill, ingestMrCapture, manualMrFill, type FillRow, type PendingFillRow } from '../src/domain/mr/booking'
import { applyMrCorrectionUnlocked } from '../src/domain/mr/corrections'
import { replaceInPlace } from '../src/domain/mr/replace'
import { deleteMrFill, rebookMrFillUnlocked } from '../src/domain/mr/recompute'
import { withRunLock } from '../src/domain/run-lock'
import { FAKE_CALL, fakeRepos, recordingNotifier } from './booking-fakes'
import { D, heldRun, lastFillId, orderOf, sellTyped, type Fakes, type Ord } from './mr-sell-fixture'
import { ev } from './mr-sell-attribute-fixture'

const STOP_TYPE = '매도/STOP(시장가)'
const LEGS: Ord[] = [{ idx: 0, kind: 'sell_loc', price: '103.00' }, { idx: 0, kind: 'stop_sell', price: '97.00' }]
const BUY = { shares: 10, price: '100.00', filledOn: '2026-11-01' } as const

// A waiting row with its read, taken in as a screenshot's row is (before the fill it replaces is booked, so nothing pairs them at intake).
async function waiting(f: Fakes, runId: number, deps: Parameters<typeof ingestMrCapture>[3], fill: RawFill, image: string) {
  const out = await ingestMrCapture(runId, { base64: image, mime: 'image/png' }, { ok: true, fills: [fill] }, deps) as { pending: PendingFillRow[] }
  return (await f.repos.pendingRepo.listPending()).find((p) => p.id === out.pending[0]!.id)!
}
const fillOf = (f: Fakes, id: number): FillRow => f._stores.fills.find((x) => x.id === id)!
const adjusts = (f: Fakes) => f._stores.ledger.filter((l) => l.kind === 'adjust')
const kindOf = async (fn: () => Promise<unknown>) => {
  try { await fn() } catch (e) { if (e instanceof DomainError) return e.kind; throw e }
  throw new Error('expected a DomainError, but the call resolved')
}

describe('replaceInPlace', () => {
  test('keeps the fill\'s id, bucket and date and writes the row\'s shares, price, fee and order identity; the row flips confirmed with its decision; the adjust row says capture-replace', async () => {
    const { f, deps, runId } = await heldRun([BUY], LEGS)
    const row = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 5, price: '97.25', fee: '1.50', date: D, orderType: STOP_TYPE, orderPrice: '0.0000', orderedShares: 5, orderTime: '22:01:02' }, 'REPL-1')
    await manualMrFill(runId, { side: 'sell', shares: 4, price: '97.10', filledOn: '2026-11-10' }, deps)
    const sellId = lastFillId(f)
    const before = (await f.repos.bucketRepo.loadState(runId)).cashCents

    const out = await withRunLock(runId, () => replaceInPlace(row, fillOf(f, sellId), deps))

    expect(out.cancelledIds).toEqual([])
    expect(f._stores.fills).toHaveLength(2)
    expect(fillOf(f, sellId)).toMatchObject({
      id: sellId, bucketIdx: 0, side: 'sell', filledOn: '2026-11-10', shares: 5, price: parseUsd('97.25'), fee: 150,
      orderType: 'stop', orderPrice: 0n, orderedShares: 5, orderTime: '22:01:02',
    })
    expect(f._stores.pending.find((p) => p.id === row.id)).toMatchObject({ status: 'confirmed', bucketIdx: 0, shares: 5, fee: 150, filledOn: '2026-11-10' })
    expect(f._stores.records.decisions).toMatchObject([{ readId: f._stores.records.reads[0]!.id, runId, outcome: 'confirmed', feeOverridden: false, final: { side: 'sell', shares: 5, price: parseUsd('97.25'), filledOn: '2026-11-10', fee: 150 } }])
    const adj = adjusts(f)
    expect(adj).toHaveLength(1)
    expect(JSON.parse(adj[0]!.ref!)).toEqual({ fillId: sellId, bookedOn: D, reason: 'capture-replace' })
    expect(adj[0]!.amountCents).toBe(48_625 - 150 - 38_840)
    expect((await f.repos.bucketRepo.loadState(runId)).cashCents - before).toBe(adj[0]!.amountCents)
  })

  test('a price of 12.3456 is kept exact', async () => {
    const { f, deps, runId } = await heldRun([{ shares: 10, price: '10.00', filledOn: '2026-11-01' }], [])
    const row = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 4, price: '12.3456', fee: '0.00', date: D }, 'REPL-4DIGITS')
    expect(row.price).toBe(123_456n)
    await manualMrFill(runId, { side: 'sell', shares: 4, price: '12.00', filledOn: D }, deps)

    await replaceInPlace(row, fillOf(f, lastFillId(f)), deps)

    expect(fillOf(f, lastFillId(f)).price).toBe(123_456n)
    expect(f._stores.pending.find((p) => p.id === row.id)!.price).toBe(123_456n)
  })

  test('a null row fee books the automatic fee at the run\'s cost', async () => {
    const f = fakeRepos()
    const deps = { repos: f.repos, today: D, notify: recordingNotifier().notify, call: FAKE_CALL }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'fee', poolCents: 1_000_000, costPpm: 2500, initialRunState: { ...emptyState(10), cashCents: 1_000_000 } })
    await manualMrFill(runId, { side: 'buy', shares: 10, price: '100.00', filledOn: '2026-11-01' }, deps)
    const row = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 6, price: '103.00', date: D }, 'REPL-FEE')
    expect(row.fee).toBeNull()
    await manualMrFill(runId, { side: 'sell', shares: 4, price: '103.00', fee: '0.00', filledOn: D }, deps)
    const id = lastFillId(f)
    expect(fillOf(f, id).fee).toBe(0)

    await replaceInPlace(row, fillOf(f, id), deps)

    const expected = feeCents(parseUsd('103.00'), 6, 2500)
    expect(expected).toBeGreaterThan(0)
    expect(fillOf(f, id).fee).toBe(expected)
    expect(f._stores.records.decisions[0]).toMatchObject({ feeOverridden: false, final: { fee: expected } })
  })

  test('a fill that is not the newest of its bucket is replaced (not-last does not apply)', async () => {
    const { f, deps, runId } = await heldRun([], [])
    const row = await waiting(f, runId, deps, { side: 'buy', ticker: 'AAPL', shares: 6, price: '100.50', fee: '0.00', date: '2026-11-10' }, 'REPL-NOTLAST')
    await manualMrFill(runId, { side: 'buy', shares: 5, price: '100.00', filledOn: '2026-11-10' }, deps)
    await manualMrFill(runId, { side: 'buy', shares: 5, price: '99.00', filledOn: '2026-11-10' }, deps)
    const [first, second] = f._stores.fills
    expect([first!.bucketIdx, second!.bucketIdx]).toEqual([0, 0])
    expect(await kindOf(() => deleteMrFill(runId, first!.id, deps))).toBe('not-last')

    await replaceInPlace(row, fillOf(f, first!.id), deps)

    expect(f._stores.fills).toHaveLength(2)
    expect(fillOf(f, first!.id)).toMatchObject({ id: first!.id, bucketIdx: 0, shares: 6, price: parseUsd('100.50'), filledOn: '2026-11-10', orderType: 'unknown' })
    expect(fillOf(f, second!.id)).toMatchObject({ shares: 5, price: parseUsd('99.00') })
    expect((await f.repos.bucketRepo.loadState(runId)).buckets[0]).toMatchObject({ state: 'held', shares: 11 })
  })

  test('the order type it writes picks the leg a bucket-emptying replace retires, and the cancelled ids come back', async () => {
    const { f, deps, runId } = await heldRun([BUY], LEGS)
    const row = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 10, price: '96.50', fee: '0.00', date: D, orderType: STOP_TYPE, orderPrice: '0.0000', orderedShares: 10 }, 'REPL-STOP')
    await manualMrFill(runId, { side: 'sell', shares: 6, price: '96.50', filledOn: D }, deps)
    expect(fillOf(f, lastFillId(f)).orderType).toBeNull()

    const out = await replaceInPlace(row, fillOf(f, lastFillId(f)), deps)

    expect(orderOf(f, 0, 'stop_sell').status).toBe('filled')
    expect(orderOf(f, 0, 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
    expect(out.cancelledIds).toEqual([orderOf(f, 0, 'sell_loc').id])
  })

  test('a row read as a sell and edited to a buy writes no order identity on the fill it replaces', async () => {
    const { f, deps, runId } = await heldRun([BUY], LEGS)
    const read = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 5, price: '97.25', fee: '0.00', date: D, orderType: STOP_TYPE, orderPrice: '0.0000', orderedShares: 5, orderTime: '22:01:02' }, 'REPL-FLIP')
    await f.repos.pendingRepo.update(read.id, { side: 'buy', shares: read.shares, price: read.price, fee: read.fee, filledOn: read.filledOn })
    const row = (await f.repos.pendingRepo.listPending()).find((p) => p.id === read.id)!
    expect(row.side).toBe('buy')
    await manualMrFill(runId, { side: 'buy', shares: 4, price: '97.10', filledOn: D }, deps)

    await replaceInPlace(row, fillOf(f, lastFillId(f)), deps)

    expect(fillOf(f, lastFillId(f))).toMatchObject({ side: 'buy', shares: 5, orderType: null, orderPrice: null, orderedShares: null, orderTime: null })
  })

  test('a row read as a sell and edited to a buy books a buy with no order identity', async () => {
    const { f, deps, runId } = await heldRun([BUY], LEGS)
    const read = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 5, price: '97.25', fee: '0.00', date: D, orderType: STOP_TYPE, orderPrice: '0.0000', orderedShares: 5, orderTime: '22:01:02' }, 'CONFIRM-FLIP')
    await f.repos.pendingRepo.update(read.id, { side: 'buy', shares: read.shares, price: read.price, fee: read.fee, filledOn: read.filledOn })

    await confirmMrPendingFill(read.id, null, deps)

    expect(f._stores.fills.at(-1)).toMatchObject({ side: 'buy', shares: 5, orderType: null, orderPrice: null, orderedShares: null, orderTime: null })
  })

  test('a row with no read stores order type unknown on the fill it replaces, as a booking of that row stores it', async () => {
    const { f, deps, runId } = await heldRun([BUY], LEGS)
    const unread = async (shares: number) => {
      const id = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares, price: parseUsd('97.25'), fee: null, filledOn: D, status: 'pending' })
      return (await f.repos.pendingRepo.listPending()).find((p) => p.id === id)!
    }
    await manualMrFill(runId, { side: 'buy', shares: 4, price: '97.10', filledOn: D }, deps)
    const replaced = lastFillId(f)

    await replaceInPlace(await unread(5), fillOf(f, replaced), deps)
    await confirmMrPendingFill((await unread(3)).id, null, deps)

    expect(fillOf(f, replaced)).toMatchObject({ shares: 5, orderType: 'unknown', orderPrice: null, orderedShares: null, orderTime: null })
    expect(f._stores.fills.at(-1)).toMatchObject({ shares: 3, orderType: 'unknown', orderPrice: null, orderedShares: null, orderTime: null })
  })

  test('refuses a row that is no longer waiting, a row of another side or ticker, and writes nothing', async () => {
    const { f, deps, runId } = await heldRun([BUY], [])
    const row = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 5, price: '97.25', date: D }, 'REPL-REFUSE')
    await manualMrFill(runId, { side: 'sell', shares: 4, price: '97.10', filledOn: D }, deps)
    const fill = fillOf(f, lastFillId(f))
    const snapshot = JSON.stringify(f._stores.fills, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

    await expect(replaceInPlace({ ...row, status: 'confirmed' }, fill, deps)).rejects.toThrow('pending-not-pending')
    expect(await kindOf(() => replaceInPlace({ ...row, side: 'buy' }, fill, deps))).toBe('invalid-fill')
    expect(await kindOf(() => replaceInPlace({ ...row, ticker: 'MSFT' }, fill, deps))).toBe('ticker-mismatch')

    expect(JSON.stringify(f._stores.fills, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(snapshot)
    expect(adjusts(f)).toHaveLength(0)
    expect(f._stores.pending.find((p) => p.id === row.id)!.status).toBe('pending')
  })
})

describe('replaceInPlace in a transaction', () => {
  test('a row that flips at the last moment throws pending-not-pending and the rebook is rolled back with its adjust row', async () => {
    const { f, deps, runId } = await heldRun([BUY], LEGS)
    const row = await waiting(f, runId, deps, { side: 'sell', ticker: 'AAPL', shares: 5, price: '97.25', fee: '1.50', date: D }, 'REPL-LATE')
    await manualMrFill(runId, { side: 'sell', shares: 4, price: '97.10', filledOn: D }, deps)
    const fill = fillOf(f, lastFillId(f))
    const before = JSON.stringify({ fills: f._stores.fills, ledger: f._stores.ledger, pending: f._stores.pending, state: await f.repos.bucketRepo.loadState(runId) }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    // another writer decides the row between the rebook and the flip: the flip finds nothing waiting
    f.repos.pendingRepo.decide = async () => false

    await expect(f.inTransaction((repos) => withRunLock(runId, () => replaceInPlace(row, fill, { ...deps, repos })))).rejects.toThrow('pending-not-pending')

    expect(JSON.stringify({ fills: f._stores.fills, ledger: f._stores.ledger, pending: f._stores.pending, state: await f.repos.bucketRepo.loadState(runId) }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(before)
    expect(adjusts(f)).toHaveLength(0)
  })
})

describe('applyMrCorrectionUnlocked', () => {
  test('applies a correction on a fill that is not the newest of its bucket', async () => {
    const { f, deps, runId } = await heldRun([], [])
    await manualMrFill(runId, { side: 'buy', shares: 5, price: '100.00', fee: '0.00', filledOn: '2026-11-10' }, deps)
    await manualMrFill(runId, { side: 'buy', shares: 5, price: '99.00', fee: '0.00', filledOn: '2026-11-10' }, deps)
    const [first] = f._stores.fills
    expect(await kindOf(() => deleteMrFill(runId, first!.id, deps))).toBe('not-last')
    const id = await f.repos.correctionRepo.insert({
      runId, fillId: first!.id, captureId: null, side: 'buy', ticker: first!.ticker,
      bookedShares: first!.shares, bookedFilledOn: first!.filledOn, bookedPrice: first!.price, bookedFee: first!.fee, proposedPrice: parseUsd('100.5000'), proposedFee: 0,
    })
    const row = (await f.repos.correctionRepo.get(id))!

    const out = await withRunLock(runId, () => applyMrCorrectionUnlocked(row, deps))

    expect(out.deltaCents).toBe(-250)
    expect(out.cancelledIds).toEqual([])
    expect(fillOf(f, first!.id)).toMatchObject({ price: parseUsd('100.50'), bucketIdx: 0 })
    expect(f._stores.corrections.find((c) => c.id === id)!.status).toBe('applied')
    expect(JSON.parse(adjusts(f)[0]!.ref!)).toMatchObject({ fillId: first!.id, reason: 'capture-correction', correctionId: id })
  })

  test('a correction that is no longer open is refused correction-not-open', async () => {
    const { f, deps, runId } = await heldRun([BUY], [])
    const buy = f._stores.fills[0]!
    const id = await f.repos.correctionRepo.insert({
      runId, fillId: buy.id, captureId: null, side: 'buy', ticker: buy.ticker,
      bookedShares: buy.shares, bookedFilledOn: buy.filledOn, bookedPrice: buy.price, bookedFee: buy.fee, proposedPrice: parseUsd('100.50'), proposedFee: 0,
    })
    const row = (await f.repos.correctionRepo.get(id))!
    expect(await kindOf(() => applyMrCorrectionUnlocked({ ...row, status: 'dismissed' }, deps))).toBe('correction-not-open')
  })
})

describe('rebookMrFillUnlocked identity fields', () => {
  test('are written only when given', async () => {
    const { f, deps, runId } = await heldRun([BUY], LEGS)
    await sellTyped(runId, 6, '97.10', deps, { ...ev('stop', '0.00', 6), orderTime: '22:00:25' })
    const id = lastFillId(f)
    expect(fillOf(f, id)).toMatchObject({ orderType: 'stop', orderPrice: 0n, orderedShares: 6, orderTime: '22:00:25' })

    await rebookMrFillUnlocked(runId, { fillId: id, shares: 6, priceStr: '97.20', feeCents: 0 }, deps)
    expect(fillOf(f, id)).toMatchObject({ price: parseUsd('97.20'), orderType: 'stop', orderPrice: 0n, orderedShares: 6, orderTime: '22:00:25' })

    await rebookMrFillUnlocked(runId, { fillId: id, shares: 6, priceStr: '97.20', feeCents: 0, orderType: 'target', orderedShares: 7 }, deps)
    expect(fillOf(f, id)).toMatchObject({ orderType: 'target', orderPrice: 0n, orderedShares: 7, orderTime: '22:00:25' })

    await rebookMrFillUnlocked(runId, { fillId: id, shares: 6, priceStr: '97.20', feeCents: 0, orderPrice: null, orderTime: null }, deps)
    expect(fillOf(f, id)).toMatchObject({ orderType: 'target', orderPrice: null, orderedShares: 7, orderTime: null })
  })
})
