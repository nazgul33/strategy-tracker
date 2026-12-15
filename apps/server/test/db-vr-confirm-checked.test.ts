import { describe, test, expect, beforeAll } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { RawFill } from '@st/ingest'
import { eq } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { visionReviews } from '../src/db/schema'
import { getRepos } from '../src/db/repos'
import type { IntakeCall } from '../src/domain/capture-reads'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { vrRecordOf } from '../src/domain/vr/pending-review'
import { rowPatch } from '../src/domain/vr/pending-support'
import { VrPendingChangedError, type VrDayWrite, type VrPendingRow } from '../src/domain/vr/repo-types'
import type { DecisionRecord } from '../src/domain/vision-records-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const TODAY = '2026-11-10'
const DAY = '2026-11-09'
const ID = { orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }

describeIf('db integration: the VR press day write', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const png = (tag: string) => ({ base64: Buffer.from(`${tag}-${uniq()}`).toString('base64'), mime: 'image/png' })
  const fill = (ticker: string, over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker, shares: 3, price: '44.39', date: DAY, ...ID, ...over })

  /** Three waiting rows of one screenshot (a: equals the typed fill, b: to book, c: left alone), a typed fill that `a` equals and one to delete. */
  async function setup() {
    const u = uniq()
    const ticker = 'V' + u.slice(-10)
    const runId = await repos.vrRunRepo.create({ ticker, name: 'vrd-' + u, costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
    const run = (await repos.vrRunRepo.get(runId))!
    const fills = [
      fill(ticker, { orderPrice: '44.39' }), fill(ticker, { price: '44.00', orderPrice: '44.00', orderTime: '09:32:00' }), fill(ticker, { price: '43.00', orderPrice: '43.00', orderTime: '09:33:00' }),
    ]
    const callId = await repos.visionCallRepo.insert({ source: 'telegram', purpose: 'read', strategy: 'vr', runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: fills.length, ms: 5, imageHash: 'h' + uniq() })
    const call: IntakeCall = { id: callId, positionOf: (f) => fills.indexOf(f) }
    await ingestVrCapture(run, png('vr'), fills, { repos, today: TODAY, call })
    const [a, b, c] = await repos.vrPendingRepo.listForRun(runId, 'pending') as [VrPendingRow, VrPendingRow, VrPendingRow]
    const typed = await repos.vrFillRepo.insert({ runId, side: 'buy', shares: 3, price: 443_900n, fee: 7, filledOn: DAY, source: 'manual' })
    const doomed = await repos.vrFillRepo.insert({ runId, side: 'buy', shares: 1, price: 430_000n, fee: 0, filledOn: DAY, source: 'manual' })
    const recordOf = async (row: VrPendingRow): Promise<DecisionRecord> => {
      const read = (await repos.captureReadRepo.forPending('vr', [row.id])).get(row.id)
      return vrRecordOf(read, row, 'confirmed', rowPatch(row, run.costPpm), false)
    }
    const write = async (over: Partial<VrDayWrite> = {}): Promise<VrDayWrite> => ({
      runId,
      confirm: [{ rowId: b.id, fill: { runId, ...rowPatch(b, run.costPpm) }, record: await recordOf(b) }],
      deleteFillIds: [doomed],
      clear: [{ rowId: a.id, record: await recordOf(a) }],
      stamp: [{ fillId: typed, orderPrice: a.orderPrice, orderType: a.orderType, orderedShares: a.orderedShares, orderTime: a.orderTime }],
      ...over,
    })
    const state = async () => ({
      rows: (await repos.vrPendingRepo.listForRun(runId)).map((r) => [r.id, r.status]),
      fills: await repos.vrFillRepo.listForRun(runId),
      decisions: (await db.select().from(visionReviews).where(eq(visionReviews.runId, runId))).length,
    })
    return { runId, a, b, c, typed, doomed, write, state }
  }

  test('writeDay writes flips, fills, deletes, clears, stamps and decisions in one transaction', async () => {
    const s = await setup()
    const ids = await repos.vrPendingRepo.writeDay(await s.write())
    expect(ids).toHaveLength(1)
    const after = await s.state()
    expect(after.rows).toEqual([[s.a.id, 'confirmed'], [s.b.id, 'confirmed'], [s.c.id, 'pending']])
    expect(after.fills.map((f) => f.id).sort()).toEqual([s.typed, ids[0]!].sort())
    expect(after.fills.find((f) => f.id === ids[0])).toMatchObject({ shares: 3, price: 440_000n, source: 'capture', ...ID, orderTime: '09:32:00', orderPrice: 440_000n })
    expect(after.fills.find((f) => f.id === s.typed)).toMatchObject({ shares: 3, price: 443_900n, fee: 7, source: 'manual', orderPrice: 443_900n, ...ID })
    expect(after.decisions).toBe(2)
  })

  test('writeDay rolls back on a row no longer waiting', async () => {
    const s = await setup()
    await repos.vrPendingRepo.reject(s.runId, s.a.id, await s.write().then((w) => w.clear[0]!.record))
    const before = await s.state()
    await expect(repos.vrPendingRepo.writeDay(await s.write())).rejects.toBeInstanceOf(VrPendingChangedError)
    expect(await s.state()).toEqual(before)
  })

  test('writeDay rolls back on a fill gone, and on an insert that fails after the flips and deletes', async () => {
    const s = await setup()
    const before = await s.state()
    await expect(repos.vrPendingRepo.writeDay(await s.write({ deleteFillIds: [s.doomed, s.doomed + 99_999] }))).rejects.toBeInstanceOf(VrPendingChangedError)
    expect(await s.state()).toEqual(before)
    await expect(repos.vrPendingRepo.writeDay(await s.write({ stamp: [{ fillId: s.typed + 99_999, orderPrice: null, orderType: 'x', orderedShares: 1, orderTime: '09:00:00' }] }))).rejects.toBeInstanceOf(VrPendingChangedError)
    expect(await s.state()).toEqual(before)
    const w = await s.write()
    const huge = { ...w.confirm[0]!, fill: { ...w.confirm[0]!.fill, shares: 2 ** 31 } }
    const failure = await repos.vrPendingRepo.writeDay({ ...w, confirm: [huge] }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(VrPendingChangedError)
    expect(await s.state()).toEqual(before)
  })
})
