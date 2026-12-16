import { describe, test, expect } from 'bun:test'
import { fakeRepos } from './booking-fakes'
import { makeFakes } from './http-fakes'
import { waitingRead } from './read-seed'

async function seeded() {
  const f = fakeRepos()
  const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TX', name: 'tx', poolCents: 1_000_000, costPpm: 10 })
  await f.repos.fillRepo.insert({ runId, bucketIdx: 0, side: 'buy', ticker: 'TX', shares: 10, price: 1_000_000n, fee: 5, filledOn: '2026-11-10', source: 'manual' })
  await f.repos.ledgerRepo.insert({ runId, kind: 'buy', amountCents: -10_005, ref: null })
  await f.repos.orderRepo.insertMany([{ runId, tradeDate: '2026-11-11', kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_100_000n, shares: 10, status: 'open' }])
  const pendingId = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'TX', shares: 1, price: 900_000n, fee: null, filledOn: '2026-11-10', status: 'pending' })
  return { ...f, runId, pendingId }
}

const tablesOf = (f: Awaited<ReturnType<typeof seeded>>) => structuredClone({
  runs: [...f._stores.runs.entries()], fills: f._stores.fills, ledger: f._stores.ledger, orders: f._stores.orders, pending: f._stores.pending,
  decisions: f._stores.records.decisions, answers: f._stores.runSplits.answers,
})

describe('the fakes: inTransaction', () => {
  test('the fakes\' inTransaction restores every table when fn throws', async () => {
    const f = await seeded()
    const before = tablesOf(f)
    const ids = { fills: f._stores.fills, orders: f._stores.orders }
    await expect(f.inTransaction(async (r) => {
      await r.fillRepo.insert({ runId: f.runId, bucketIdx: 1, side: 'buy', ticker: 'TX', shares: 5, price: 900_000n, fee: 3, filledOn: '2026-11-10', source: 'manual' })
      await r.fillRepo.update!(f.runId, 1, { shares: 99 })
      await r.ledgerRepo.insert({ runId: f.runId, kind: 'adjust', amountCents: 7, ref: null })
      await r.orderRepo.setStatus(1, 'cancelled', 'other')
      await r.pendingRepo.decide(f.pendingId, 'confirmed')
      await r.runRepo.updateStatus(f.runId, 'closed')
      throw new Error('refused')
    })).rejects.toThrow('refused')
    expect(tablesOf(f)).toEqual(before)
    // the tables are restored in place: what a test or a closure holds is still the live table
    expect(f._stores.fills).toBe(ids.fills)
    expect(f._stores.orders).toBe(ids.orders)
    expect((await f.repos.fillRepo.listForRun(f.runId)).map((x) => x.shares)).toEqual([10])
  })

  test('commits when fn resolves', async () => {
    const f = await seeded()
    const out = await f.inTransaction(async (r) => {
      await r.ledgerRepo.insert({ runId: f.runId, kind: 'adjust', amountCents: 7, ref: null })
      await r.orderRepo.setStatus(1, 'cancelled', 'other')
      await r.pendingRepo.decide(f.pendingId, 'rejected')
      return 'done'
    })
    expect(out).toBe('done')
    expect(f._stores.ledger.map((l) => l.kind)).toEqual(['buy', 'adjust'])
    expect(f._stores.orders[0]!.status).toBe('cancelled')
    expect(f._stores.pending[0]!.status).toBe('rejected')
  })
})

const DECISION = { readId: 1, captureId: 7, runId: 1, outcome: 'confirmed' as const, final: null, feeOverridden: false }

describe('the fakes: inTransaction also restores decisions, corrections and capture images', () => {
  const corrected = (runId: number) => ({
    runId, fillId: 1, captureId: 7, side: 'buy' as const, ticker: 'TX', bookedShares: 10, bookedFilledOn: '2026-11-10', bookedPrice: 1_000_000n, bookedFee: 5, proposedPrice: 1_010_000n, proposedFee: 5,
  })

  test('fakeRepos: a throw puts back the decisions, the corrections and the image bytes and keep flag, the bytes still a Buffer', async () => {
    const f = await seeded()
    const bytes = Buffer.from('png-bytes')
    await f.repos.captureImageRepo.insertIgnore({ captureId: 7, mime: 'image/png', bytes, byteLen: bytes.length })
    const correctionId = await f.repos.correctionRepo.insert(corrected(f.runId))
    await f.repos.pendingRepo.insertMany([{ runId: f.runId, captureId: 7, bucketIdx: null, side: 'buy', ticker: 'TX', shares: 2, price: 800_000n, fee: null, filledOn: '2026-11-10', status: 'pending' }], undefined)
    await expect(f.inTransaction(async (r) => {
      await r.correctionRepo.decide(correctionId, 'applied', [DECISION])
      await r.pendingRepo.decide(f.pendingId, 'confirmed', undefined, { decision: { ...DECISION, readId: 2 }, keepCaptureId: 7 })
      await r.captureImageRepo.deleteFor(7)
      expect(f._stores.records.decisions).toHaveLength(2)
      expect(f._stores.corrections[0]!.status).toBe('applied')
      throw new Error('refused')
    })).rejects.toThrow('refused')
    expect(f._stores.records.decisions).toEqual([])
    expect(f._stores.corrections.map((c) => c.status)).toEqual(['open'])
    expect(f._stores.captureImages).toHaveLength(1)
    expect(f._stores.captureImages[0]).toMatchObject({ captureId: 7, keep: false })
    expect(Buffer.isBuffer(f._stores.captureImages[0]!.bytes)).toBe(true)
    expect(f._stores.captureImages[0]!.bytes.toString()).toBe('png-bytes')
    expect(f._stores.pending.find((p) => p.id === f.pendingId)!.status).toBe('pending')
  })

  test('fakeRepos: the raised keep flag is put back, and the capture-to-run map and sample marks too', async () => {
    const f = await seeded()
    await f.repos.captureImageRepo.insertIgnore({ captureId: 7, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 })
    await expect(f.inTransaction(async (r) => {
      await r.captureImageRepo.setKeep(7)
      f._stores.sampleMarked.add(7)
      f._stores.records.captureRuns.set(7, f.runId)
      throw new Error('refused')
    })).rejects.toThrow('refused')
    expect(f._stores.captureImages[0]!.keep).toBe(false)
    expect(f._stores.sampleMarked.size).toBe(0)
    expect(f._stores.records.captureRuns.has(7)).toBe(false)
  })

  test('makeFakes: the same, with the reads, the decisions, the corrections and the images', async () => {
    const f = makeFakes()
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TX', name: 'tx', poolCents: 1_000_000, costPpm: 10 })
    await f.repos.captureImageRepo.insertIgnore({ captureId: 7, mime: 'image/png', bytes: Buffer.from('abc'), byteLen: 3 })
    const correctionId = await f.repos.correctionRepo.insert(corrected(runId))
    await f.repos.captureReadRepo.insertMany([waitingRead('mr', 1, { captureId: 7 })])
    const readsBefore = f.records.reads.length
    await expect(f.inTransaction(async (r) => {
      await r.correctionRepo.decide(correctionId, 'applied', [{ ...DECISION, runId }])
      await r.captureImageRepo.setKeep(7)
      await f.records.captureReadRepo.insertMany([waitingRead('mr', 2, { captureId: 7 })])
      f.records.captureRuns.set(7, runId)
      f.sampleMarked.add(7)
      throw new Error('refused')
    })).rejects.toThrow('refused')
    expect(f.records.decisions).toEqual([])
    expect(f.records.reads).toHaveLength(readsBefore)
    expect(f.corrections.map((c) => c.status)).toEqual(['open'])
    expect(f.captureImages[0]).toMatchObject({ captureId: 7, keep: false })
    expect(Buffer.isBuffer(f.captureImages[0]!.bytes)).toBe(true)
    expect(f.records.captureRuns.has(7)).toBe(false)
    expect(f.sampleMarked.has(7)).toBe(false)
  })
})
