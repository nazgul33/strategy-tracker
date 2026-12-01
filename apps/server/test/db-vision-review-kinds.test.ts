import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// Mean reversion's and IB's Vision review pages list and discard their own strategy's kept captures only.
describeIf('db integration: Vision review of mean reversion and IB kept apart', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  // Every capture a test makes, with its image and its records, goes after the test, a failing one too: st_test is shared.
  const made: number[] = []
  afterEach(async () => {
    for (const captureId of made.splice(0)) {
      await repos.captureImageRepo.deleteFor(captureId)
      await repos.visionReviewRepo.deleteFor(captureId)
      await repos.ibVisionReviewRepo.deleteFor(captureId)
    }
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  // pending_fill_id is unique per table and has no foreign key; a random id keeps the suites that share st_test apart.
  const pendingFillId = () => 1_000_000_000 + Math.floor(Math.random() * 1_000_000_000)

  async function capture(kind: 'mr' | 'ib', keep: boolean, createdAt?: string): Promise<{ runId: number; captureId: number }> {
    const u = uniq()
    const runId = kind === 'mr'
      ? await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'K' + u.slice(-10), name: 'kinds-' + u, poolCents: 1000, costPpm: 10 })
      : await repos.ibRunRepo.create({
        ticker: 'K' + u.slice(-10), name: 'kinds-' + u, costPpm: 25, startDate: '2026-11-02',
        splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
        acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
      })
    const captureId = (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + u, status: 'parsed' })).id!
    made.push(captureId)
    await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('png'), byteLen: 3 })
    if (keep) await repos.captureImageRepo.setKeep(captureId)
    if (createdAt) await db.execute(sql`UPDATE capture_images SET created_at = ${createdAt} WHERE capture_id = ${captureId}`)
    return { runId, captureId }
  }
  const values = (runId: number, captureId: number) => ({
    runId, captureId, pendingFillId: pendingFillId(), ticker: 'KK', outcome: 'confirmed' as const,
    detectedSide: 'buy' as const, detectedShares: 5, detectedPrice: 1234567n, detectedFilledOn: '2026-02-10', detectedFee: null,
    finalSide: 'buy' as const, finalShares: 6, finalPrice: 1234567n, finalFilledOn: '2026-02-10', finalFee: 3, edited: true, feeOverridden: false,
  })
  const mrRecord = (c: { runId: number; captureId: number }) => repos.visionReviewRepo.insertIgnore(values(c.runId, c.captureId))
  const ibRecord = async (c: { runId: number; captureId: number }) => { await db.insert(s.ibVisionReviews).values(values(c.runId, c.captureId)) }
  const hasImage = async (captureId: number) => (await repos.captureImageRepo.existingIds([captureId])).has(captureId)
  const ids = (rows: { captureId: number }[]) => rows.map((r) => r.captureId)

  test('listKept and listKeptIb each count their own strategy\'s captures only, so the other strategy\'s newer ones push nothing out', async () => {
    // Newest first: ib3, mr3, ib2, mr2, ib1, mr1, and a kept image with no record at all, newer than every one of them.
    const mine: Record<string, { runId: number; captureId: number }> = {}
    const stamps = [['mr1', 'mr', '2100-01-01'], ['ib1', 'ib', '2100-02-01'], ['mr2', 'mr', '2100-03-01'], ['ib2', 'ib', '2100-04-01'], ['mr3', 'mr', '2100-05-01'], ['ib3', 'ib', '2100-06-01']] as const
    for (const [name, kind, day] of stamps) {
      mine[name] = await capture(kind, true, `${day} 00:00:00`)
      await (kind === 'mr' ? mrRecord : ibRecord)(mine[name]!)
    }
    const bare = await capture('mr', true, '2100-07-01 00:00:00')
    const id = (name: string) => mine[name]!.captureId
    expect(ids(await repos.captureImageRepo.listKept(1))).toEqual([id('mr3')])
    expect(ids(await repos.captureImageRepo.listKept(2))).toEqual([id('mr3'), id('mr2')])
    expect(ids(await repos.captureImageRepo.listKeptIb(1))).toEqual([id('ib3')])
    expect(ids(await repos.captureImageRepo.listKeptIb(2))).toEqual([id('ib3'), id('ib2')])
    expect(ids(await repos.captureImageRepo.listKept(1000)).filter((x) => x !== bare.captureId && Object.values(mine).some((m) => m.captureId === x))).toEqual([id('mr3'), id('mr2'), id('mr1')])
    expect(ids(await repos.captureImageRepo.listKeptIb(1000)).filter((x) => Object.values(mine).some((m) => m.captureId === x))).toEqual([id('ib3'), id('ib2'), id('ib1')])
    expect(ids(await repos.captureImageRepo.listKept(1000))).not.toContain(bare.captureId)
    expect(ids(await repos.captureImageRepo.listKeptIb(1000))).not.toContain(bare.captureId)
  })

  test('listKept and listKeptIb leave out an unkept capture that has records, and keep the listing shape', async () => {
    const unkept = await capture('ib', false)
    await ibRecord(unkept)
    const kept = await capture('ib', true, '2100-08-01 00:00:00')
    await ibRecord(kept)
    const [entry] = await repos.captureImageRepo.listKeptIb(1)
    expect(entry).toEqual({ captureId: kept.captureId, mime: 'image/png', byteLen: 3, createdAt: expect.any(String) })
    expect(ids(await repos.captureImageRepo.listKeptIb(1000))).not.toContain(unkept.captureId)
  })

  test('captureImageRepo.discard removes a kept capture\'s image and mean reversion records, and answers false for anything else', async () => {
    const mr = await capture('mr', true)
    const other = await capture('mr', true)
    await mrRecord(mr)
    await mrRecord(other)
    const unkept = await capture('mr', false)
    await mrRecord(unkept)
    const noRecord = await capture('mr', true)
    const ib = await capture('ib', true)
    await ibRecord(ib)

    expect(await repos.captureImageRepo.discard(unkept.captureId)).toBe(false)
    expect(await repos.captureImageRepo.discard(noRecord.captureId)).toBe(false)
    expect(await repos.captureImageRepo.discard(ib.captureId)).toBe(false)
    expect(await repos.captureImageRepo.discard(2_000_000_000)).toBe(false)
    for (const c of [unkept, noRecord, ib]) expect(await hasImage(c.captureId)).toBe(true)
    expect(await repos.visionReviewRepo.listForCaptures([unkept.captureId])).toHaveLength(1)
    expect(await repos.ibVisionReviewRepo.listForCaptures([ib.captureId])).toHaveLength(1)

    expect(await repos.captureImageRepo.discard(mr.captureId)).toBe(true)
    expect(await hasImage(mr.captureId)).toBe(false)
    expect(await repos.visionReviewRepo.listForCaptures([mr.captureId])).toEqual([])
    expect(await hasImage(other.captureId)).toBe(true)
    expect(await repos.visionReviewRepo.listForCaptures([other.captureId])).toHaveLength(1)
    expect(await repos.captureImageRepo.discard(mr.captureId)).toBe(false)
  })

  test('ibVisionReviewRepo.discard removes a kept capture\'s image and IB records, and answers false for anything else', async () => {
    const ib = await capture('ib', true)
    const other = await capture('ib', true)
    await ibRecord(ib)
    await ibRecord(other)
    const unkept = await capture('ib', false)
    await ibRecord(unkept)
    const noRecord = await capture('ib', true)
    const mr = await capture('mr', true)
    await mrRecord(mr)

    expect(await repos.ibVisionReviewRepo.discard(unkept.captureId)).toBe(false)
    expect(await repos.ibVisionReviewRepo.discard(noRecord.captureId)).toBe(false)
    expect(await repos.ibVisionReviewRepo.discard(mr.captureId)).toBe(false)
    expect(await repos.ibVisionReviewRepo.discard(2_000_000_000)).toBe(false)
    for (const c of [unkept, noRecord, mr]) expect(await hasImage(c.captureId)).toBe(true)
    expect(await repos.ibVisionReviewRepo.listForCaptures([unkept.captureId])).toHaveLength(1)
    expect(await repos.visionReviewRepo.listForCaptures([mr.captureId])).toHaveLength(1)

    expect(await repos.ibVisionReviewRepo.discard(ib.captureId)).toBe(true)
    expect(await hasImage(ib.captureId)).toBe(false)
    expect(await repos.ibVisionReviewRepo.listForCaptures([ib.captureId])).toEqual([])
    expect(await hasImage(other.captureId)).toBe(true)
    expect(await repos.ibVisionReviewRepo.listForCaptures([other.captureId])).toHaveLength(1)
    expect(await repos.ibVisionReviewRepo.discard(ib.captureId)).toBe(false)
  })
})
