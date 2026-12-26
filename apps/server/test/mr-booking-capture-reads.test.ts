import { describe, test, expect } from 'bun:test'
import { parseUsd } from '@st/core/money'
import type { ExtractResult, RawFill } from '@st/ingest'
import { ingestMrCapture } from '../src/domain/mr/booking'
import type { IntakeCall } from '../src/domain/capture-reads'
import { fakeRepos } from './booking-fakes'
import { makeVisionRecordsFake } from './vision-records-fakes'
import { seedRead } from './read-seed'

const TODAY = '2026-11-15'
const sox = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: 'SOXL', shares: 10, price: '30.00', date: '2026-11-12', ...over })
const img = (b64: string) => ({ base64: b64, mime: 'image/png' })
const ext = (...fills: RawFill[]): ExtractResult => ({ ok: true, fills })

async function setup(name: string) {
  const records = makeVisionRecordsFake()
  const f = fakeRepos(records)
  const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SOXL', name, poolCents: 1_000_000, costPpm: 100 })
  const callFor = (fills: readonly RawFill[], id = 1): IntakeCall => ({ id, positionOf: (x) => fills.indexOf(x) })
  const take = (b64: string, fills: RawFill[], id = 1) => ingestMrCapture(runId, img(b64), ext(...fills), { repos: f.repos, today: TODAY, call: callFor(fills, id) })
  const seedFill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) =>
    f.repos.fillRepo.insert({ runId, bucketIdx: 0, side, ticker: 'SOXL', shares, price: parseUsd(price), fee: 0, filledOn, source: 'capture' })
  const seedPending = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) =>
    f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side, ticker: 'SOXL', shares, price: parseUsd(price), fee: null, filledOn, status: 'pending' })
  return { f, records, runId, take, seedFill, seedPending }
}

describe('an MR screenshot\'s fills become reads', () => {
  test('a fresh fill is a row read linked to its waiting row, carrying everything the model read', async () => {
    const s = await setup('r1')
    const fills = [sox({ fee: '0.32', orderType: 'LOC', orderPrice: '30.50', orderedShares: 12, orderTime: '09:31:02' }), sox({ side: 'sell', shares: 4, price: '31.00', date: undefined, orderPrice: '0' })]
    const out = await s.take('R1', fills) as { pending: { id: number }[] }
    expect(s.records.reads).toMatchObject([
      {
        visionCallId: 1, captureId: 1, position: 0, side: 'buy', ticker: 'SOXL', shares: 10, price: parseUsd('30.00'), fee: 32, filledOn: '2026-11-12', orderType: 'LOC',
        orderPrice: parseUsd('30.50'), orderPriceRead: true, orderedShares: 12, orderTime: '09:31:02', disposition: 'row', pendingStrategy: 'mr', pendingId: out.pending[0]!.id, correctionId: null, cites: null,
      },
      { position: 1, side: 'sell', fee: null, filledOn: null, orderType: null, orderPrice: 0n, orderPriceRead: true, disposition: 'row', pendingStrategy: 'mr', pendingId: out.pending[1]!.id },
    ])
  })

  test('an order price that was not read is not "read"', async () => {
    const s = await setup('r2')
    await s.take('R2', [sox()])
    expect(s.records.reads[0]).toMatchObject({ orderPrice: null, orderPriceRead: false })
  })

  test('row, duplicate and conflict dispositions, each with what it was matched against', async () => {
    const s = await setup('r3')
    await s.seedFill('sell', 44, '66.03', '2026-11-11')
    await s.seedPending('buy', 7, '12.00', '2026-11-12')
    const fills = [
      sox({ shares: 3, price: '9.99', date: '2026-11-13' }), // fresh
      sox({ shares: 7, price: '12.00' }), // the waiting row again: an exact duplicate
      sox({ side: 'sell', shares: 44, price: '64.07', date: '2026-11-11' }), // the booked sell at another price: a conflict
    ]
    const out = await s.take('R3', fills) as { pending: { id: number }[]; conflicts: { correction: { id: number } }[] }
    const byPos = [...s.records.reads].sort((a, b) => a.position - b.position)
    expect(byPos.map((r) => r.disposition)).toEqual(['row', 'duplicate', 'conflict'])
    expect(byPos[0]).toMatchObject({ pendingStrategy: 'mr', pendingId: out.pending[0]!.id, cites: null })
    expect(byPos[1]).toMatchObject({ pendingStrategy: null, pendingId: null, cites: { kind: 'waiting', day: '2026-11-12', shares: 7, price: parseUsd('12.00'), orderPrice: null } })
    expect(byPos[2]).toMatchObject({
      pendingId: null, correctionId: out.conflicts[0]!.correction.id,
      cites: { kind: 'booked', id: s.f._stores.fills[0]!.id, day: '2026-11-11', shares: 44, price: parseUsd('66.03') },
    })
    expect(byPos[2]!.correctionId).not.toBeNull()
  })

  test('a fill matching a waiting row at another price is a conflict with no correction', async () => {
    const s = await setup('r4')
    await s.seedPending('buy', 7, '12.00', '2026-11-12')
    await s.take('R4', [sox({ shares: 7, price: '12.50' })])
    expect(s.records.reads).toMatchObject([{ disposition: 'conflict', correctionId: null, cites: { kind: 'waiting', price: parseUsd('12.00') } }])
  })

  test('when every fill was known the reads are still recorded, as duplicates, and the outcome is duplicate', async () => {
    const s = await setup('r5')
    await s.seedFill('buy', 5, '20.00', '2026-11-12')
    const out = await s.take('R5', [sox({ shares: 5, price: '20.00' })])
    expect(out).toBe('duplicate')
    expect(s.records.reads).toMatchObject([{ captureId: 1, disposition: 'duplicate', pendingId: null, cites: { kind: 'booked', shares: 5 } }])
  })

  test('an older view of a grown order (fewer shares of one order) is a duplicate citing the larger entry', async () => {
    const s = await setup('r6')
    const id = await s.f.repos.pendingRepo.insert({ runId: s.runId, captureId: null, bucketIdx: null, side: 'sell', ticker: 'SOXL', shares: 20, price: parseUsd('40.00'), fee: null, filledOn: '2026-11-12', status: 'pending' })
    await seedRead(s.records.captureReadRepo, 'mr', id, {
      side: 'sell', ticker: 'SOXL', shares: 20, price: parseUsd('40.00'), filledOn: '2026-11-12', orderType: 'LOC', orderPrice: parseUsd('40.00'), orderPriceRead: true, orderedShares: 30, orderTime: '09:31:02', captureId: 99, visionCallId: 9,
    })
    const out = await s.take('R6', [sox({ side: 'sell', shares: 12, price: '40.00', orderType: 'LOC', orderPrice: '40.00', orderedShares: 30, orderTime: '09:31:02' })])
    expect(out).toBe('duplicate')
    expect(s.records.reads.slice(1)).toMatchObject([{ disposition: 'duplicate', cites: { kind: 'waiting', shares: 20 } }]) // the first read is the waiting row's own
  })

  test('the same screenshot sent again is refused and writes no reads', async () => {
    const s = await setup('r7')
    const fills = [sox()]
    await s.take('R7', fills)
    expect(await s.take('R7', fills, 2)).toBe('duplicate')
    expect(s.records.reads).toHaveLength(1)
  })

  test('a screenshot read again after its rows were handled is linked to the newest call', async () => {
    const s = await setup('r8')
    const out = await s.take('R8', [sox()]) as { pending: { id: number }[] }
    await s.f.repos.pendingRepo.decide(out.pending[0]!.id, 'rejected')
    await s.take('R8', [sox({ shares: 11 })], 2)
    expect(s.f._stores.captures).toMatchObject([{ id: 1, visionCallId: 2 }])
    expect(s.records.reads.map((r) => [r.visionCallId, r.captureId])).toEqual([[1, 1], [2, 1]])
  })

  test('without a call nothing is recorded and booking is as before', async () => {
    const s = await setup('r9')
    const out = await ingestMrCapture(s.runId, img('R9'), ext(sox()), { repos: s.f.repos, today: TODAY }) as { pending: unknown[] }
    expect(out.pending).toHaveLength(1)
    expect(s.records.reads).toEqual([])
  })
})
