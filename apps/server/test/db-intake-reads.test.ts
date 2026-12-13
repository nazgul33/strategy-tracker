import { describe, test, expect, beforeAll } from 'bun:test'
import { parseUsd } from '@st/core'
import type { RawFill } from '@st/ingest'
import { eq, inArray } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { captures } from '../src/db/schema'
import { visionCalls } from '../src/db/schema-vision'
import { getRepos } from '../src/db/repos'
import { ingestCapture } from '../src/domain/booking'
import { readOfFill, type IntakeCall } from '../src/domain/capture-reads'
import { ingestIbCapture } from '../src/domain/ib/capture'
import type { NewCaptureRead } from '../src/domain/vision-records-types'
import { NO_SNAPSHOT } from './booking-fakes'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: the reads of an intake are written in its rows\' transaction', () => {
  let repos: ReturnType<typeof getRepos>
  let db: Db
  const captureCall = async (id: number) => (await db.select({ v: captures.visionCallId }).from(captures).where(eq(captures.id, id)))[0]!.v
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const call = (fills: readonly RawFill[]): Promise<IntakeCall> =>
    repos.visionCallRepo.insert({
      source: 'telegram', purpose: 'read', strategy: 'mr', runId: null, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: fills.length, ms: 5, imageHash: 'h' + uniq(),
    }).then((id) => ({ id, positionOf: (f: RawFill) => fills.indexOf(f) }))
  const png = (tag: string) => ({ base64: Buffer.from(`${tag}-${uniq()}`).toString('base64'), mime: 'image/png' })

  test('MR: row, duplicate and conflict reads are stored with the pending rows and the capture points at the call', async () => {
    const ticker = 'RD' + uniq().slice(-8)
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: 'reads-' + uniq(), poolCents: 1_000_000, costPpm: 10 })
    await repos.fillRepo.insert({ runId, bucketIdx: 0, side: 'sell', ticker, shares: 44, price: parseUsd('66.03'), fee: 0, filledOn: '2026-11-11', source: 'capture' })
    await repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker, shares: 7, price: parseUsd('12.00'), fee: null, filledOn: '2026-11-12', status: 'pending', ...NO_SNAPSHOT })
    const fills: RawFill[] = [
      { side: 'buy', ticker, shares: 3, price: '9.99', date: '2026-11-13', fee: '0.05', orderPrice: '10.00' },
      { side: 'buy', ticker, shares: 7, price: '12.00', date: '2026-11-12' },
      { side: 'sell', ticker, shares: 44, price: '64.07', date: '2026-11-11' },
    ]
    const c = await call(fills)
    const out = await ingestCapture(runId, png('mr'), { ok: true, fills }, { repos, today: '2026-11-15', call: c }) as { pending: { id: number; captureId: number }[]; conflicts: { correction: { id: number } }[] }
    const captureId = out.pending[0]!.captureId
    const reads = await repos.captureReadRepo.listForCaptures([captureId])
    expect(reads.map((r) => [r.position, r.disposition, r.visionCallId])).toEqual([[0, 'row', c.id], [1, 'duplicate', c.id], [2, 'conflict', c.id]])
    expect(reads[0]).toMatchObject({ pendingStrategy: 'mr', pendingId: out.pending[0]!.id, fee: 5, orderPrice: parseUsd('10.00'), orderPriceRead: true, price: parseUsd('9.99') })
    expect(reads[1]).toMatchObject({ pendingId: null, cites: { kind: 'waiting', shares: 7, price: parseUsd('12.00') } })
    expect(reads[2]).toMatchObject({ correctionId: out.conflicts[0]!.correction.id, cites: { kind: 'booked', shares: 44, price: parseUsd('66.03') } })
    expect((await repos.captureReadRepo.forPending('mr', [out.pending[0]!.id])).get(out.pending[0]!.id)!.id).toBe(reads[0]!.id)
    const row = await repos.pendingRepo.get(out.pending[0]!.id)
    expect(row).toMatchObject({ detectedShares: 3, detectedPrice: parseUsd('9.99') })
    expect(await captureCall(captureId)).toBe(c.id)
  })

  test('a call stores the rows validation refused and defaults to 0', async () => {
    const withCount = await repos.visionCallRepo.insert({ source: 'web', purpose: 'read', strategy: 'mr', runId: null, model: 'm', promptVersion: 'abcdef012345', outcome: 'empty', detail: 'no valid fills', fills: 0, invalid: 3, ms: 5, imageHash: 'h' + uniq() })
    const without = await repos.visionCallRepo.insert({ source: 'web', purpose: 'read', strategy: 'mr', runId: null, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + uniq() })
    const rows = await db.select({ id: visionCalls.id, invalid: visionCalls.invalid }).from(visionCalls).where(inArray(visionCalls.id, [withCount, without]))
    expect(Object.fromEntries(rows.map((r) => [r.id, r.invalid]))).toEqual({ [withCount]: 3, [without]: 0 })
  })

  test('MR: a read that fails leaves no pending row', async () => {
    const ticker = 'RF' + uniq().slice(-8)
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker, name: 'reads-fail-' + uniq(), poolCents: 1_000_000, costPpm: 10 })
    const f: RawFill = { side: 'buy', ticker, shares: 3, price: '9.99', date: '2026-11-13' }
    const c = await call([f])
    const draft = readOfFill(f, c, null, 'row')
    const row = { runId, captureId: null, bucketIdx: null, side: 'buy' as const, ticker, shares: 3, price: parseUsd('9.99'), fee: null, filledOn: '2026-11-13', status: 'pending' as const, ...NO_SNAPSHOT }
    // two reads for one row: the batch is refused for its length, after the row went in
    await expect(repos.pendingRepo.insertMany([row], { ofRows: [draft, draft], others: [] })).rejects.toThrow()
    expect((await repos.pendingRepo.listPending()).filter((r) => r.runId === runId)).toEqual([])
    // the same pair twice: the second read refuses and the row goes with it
    const dup: NewCaptureRead = { ...draft, pendingStrategy: 'mr', pendingId: 1 }
    await expect(repos.pendingRepo.insertMany([row], { ofRows: [draft], others: [dup, dup] })).rejects.toThrow()
    expect((await repos.pendingRepo.listPending()).filter((r) => r.runId === runId)).toEqual([])
  })

  test('IB: one read per fill, linked to its waiting row; a drop is a duplicate read', async () => {
    const u = uniq()
    const runId = await repos.ibRunRepo.create({
      ticker: 'I' + u.slice(-10), name: 'ib-reads-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
    const run = (await repos.ibRunRepo.get(runId))!
    const [seedId] = await repos.ibPendingRepo.insertMany([{ runId, captureId: (await repos.captureRepo.insert({ runId, chatId: null, imageHash: 'seed' + u, status: 'parsed' })).id!, side: 'buy', shares: 2, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null }]) as [number]
    const fills: RawFill[] = [
      { side: 'buy', ticker: run.ticker, shares: 3, price: '46.10', date: '2026-11-04', orderPrice: '46.20' },
      { side: 'buy', ticker: run.ticker, shares: 2, price: '45.15', date: '2026-11-03' },
      { side: 'sell', ticker: run.ticker, shares: 1, price: '50.00' },
    ]
    const c = await call(fills)
    const image = png('ib')
    const out = await ingestIbCapture(run, image, fills, { repos, today: '2026-11-05', call: c })
    expect(out).toMatchObject({ waiting: 2, dropped: 1 })
    const rows = await repos.ibPendingRepo.listForRun(runId, 'pending')
    const mine = rows.filter((r) => r.captureId !== rows[0]!.captureId || r.shares !== 2)
    const captureId = rows.find((r) => r.shares === 3)!.captureId
    const reads = await repos.captureReadRepo.listForCaptures([captureId])
    expect(reads.map((r) => [r.position, r.disposition, r.visionCallId])).toEqual([[0, 'row', c.id], [1, 'duplicate', c.id], [2, 'row', c.id]])
    expect(reads[1]).toMatchObject({ pendingId: null, cites: { kind: 'waiting', id: seedId, shares: 2, price: 451_500n, day: '2026-11-03' } })
    expect(reads[2]).toMatchObject({ filledOn: null, orderPriceRead: false })
    const linked = await repos.captureReadRepo.forPending('ib', mine.map((r) => r.id))
    expect([...linked.values()].map((r) => r.position).sort()).toEqual([0, 2])
    expect(rows.find((r) => r.shares === 3)).toMatchObject({ detectedShares: 3 })
    expect(await captureCall(captureId)).toBe(c.id)
  })
})
