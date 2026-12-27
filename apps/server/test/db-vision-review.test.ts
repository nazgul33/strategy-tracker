import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { describeIf } from './db-gate'
import { sql, type SQL } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'

describeIf('db integration', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  // The driver returns [rows, fields] for a SELECT; drizzle types raw execute as the write header.
  async function selectRows<T>(q: SQL): Promise<T[]> {
    const [rows] = (await db.execute(q)) as unknown as [T[], unknown]
    return rows
  }

  describe('vision review storage', () => {
    // Every capture a test makes, with its image and its records, goes after the test, a failing one too: st_test is shared.
    const made: number[] = []
    afterEach(async () => {
      for (const captureId of made.splice(0)) {
        await repos.captureImageRepo.deleteFor(captureId)
      }
    })

    async function newCapture(): Promise<{ runId: number; captureId: number }> {
      const stamp = Date.now() + '-' + Math.random().toString(36).slice(2)
      const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'V' + stamp.slice(-8), name: 'vision-' + stamp, poolCents: 1000, costPpm: 10 })
      const ins = await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + stamp, status: 'pending' })
      made.push(ins.id!)
      return { runId, captureId: ins.id! }
    }

    test('captureImageRepo: insertIgnore stores binary bytes once, a second call reports false and keeps them; deleteFor removes them', async () => {
      const { captureId } = await newCapture()
      const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
      expect(await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes, byteLen: bytes.length })).toBe(true)
      expect(await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/jpeg', bytes: Buffer.from('two'), byteLen: 3 })).toBe(false)
      const got = (await repos.captureImageRepo.getBytes(captureId))!
      expect(got.mime).toBe('image/png')
      expect(Buffer.isBuffer(got.bytes)).toBe(true)
      expect(got.bytes.equals(bytes)).toBe(true)
      expect(await repos.captureImageRepo.getBytes(2_000_000_000)).toBeNull()
      await repos.captureImageRepo.deleteFor(captureId)
      expect(await repos.captureImageRepo.getBytes(captureId)).toBeNull()
    })

    test('captureImageRepo: existingIds reports the captures that have bytes, keptIds the kept ones, among the ids asked for', async () => {
      const kept = await newCapture()
      const unkept = await newCapture()
      const noImage = await newCapture()
      for (const c of [kept, unkept]) await repos.captureImageRepo.insertIgnore({ captureId: c.captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
      await repos.captureImageRepo.setKeep(kept.captureId)
      const asked = [kept.captureId, unkept.captureId, noImage.captureId, 2_000_000_000]
      expect(await repos.captureImageRepo.existingIds(asked)).toEqual(new Set([kept.captureId, unkept.captureId]))
      expect([...(await repos.captureImageRepo.keptIds(asked))]).toEqual([kept.captureId])
      expect((await repos.captureImageRepo.existingIds([])).size).toBe(0)
      expect((await repos.captureImageRepo.keptIds([])).size).toBe(0)
    })


    // The flip, the decision and the keep flag are one transaction (MR's confirm and reject).
    describe('pendingRepo.decide with a record', () => {
      const waiting = async (runId: number, captureId: number) => repos.pendingRepo.insert({ runId, captureId, bucketIdx: null, side: 'buy', ticker: 'V', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', status: 'pending' })
      const statusOf = async (id: number) => (await repos.pendingRepo.get(id))!.status
      const decisionsOf = async (captureId: number) => (await db.execute(sql`select outcome from vision_reviews where capture_id = ${captureId}`) as unknown as [{ outcome: string }[], unknown])[0]

      test('the flip, the decision and the keep flag are written together', async () => {
        const { runId, captureId } = await newCapture()
        await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
        const id = await waiting(runId, captureId)
        const ok = await repos.pendingRepo.decide(id, 'rejected', undefined, { decision: { readId: 904_000_000, captureId, runId, outcome: 'rejected', final: null, feeOverridden: false }, keepCaptureId: captureId })
        expect(ok).toBe(true)
        expect(await statusOf(id)).toBe('rejected')
        expect((await decisionsOf(captureId)).map((d) => d.outcome)).toEqual(['rejected'])
        expect(await repos.captureImageRepo.isKept(captureId)).toBe(true)
      })

      test('a decision that cannot be written leaves the row waiting and the image unkept', async () => {
        const { runId, captureId } = await newCapture()
        await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
        const id = await waiting(runId, captureId)
        // read_id is NOT NULL: a decision with none cannot be inserted
        const broken = { readId: null as unknown as number, captureId, runId, outcome: 'rejected' as const, final: null, feeOverridden: false }
        await expect(repos.pendingRepo.decide(id, 'rejected', undefined, { decision: broken, keepCaptureId: captureId })).rejects.toThrow()
        expect(await statusOf(id)).toBe('pending')
        expect(await decisionsOf(captureId)).toEqual([])
        expect(await repos.captureImageRepo.isKept(captureId)).toBe(false)
      })

      test('a row already decided writes nothing: false, no decision, no keep flag', async () => {
        const { runId, captureId } = await newCapture()
        await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
        const id = await waiting(runId, captureId)
        await repos.pendingRepo.decide(id, 'rejected')
        const again = await repos.pendingRepo.decide(id, 'rejected', undefined, { decision: { readId: 904_000_001, captureId, runId, outcome: 'rejected', final: null, feeOverridden: false }, keepCaptureId: captureId })
        expect(again).toBe(false)
        expect(await decisionsOf(captureId)).toEqual([])
        expect(await repos.captureImageRepo.isKept(captureId)).toBe(false)
      })

      test('a decision with no read (null) still raises the keep flag, and a decision is written with no image stored', async () => {
        const { runId, captureId } = await newCapture()
        await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
        await repos.pendingRepo.decide(await waiting(runId, captureId), 'rejected', undefined, { decision: null, keepCaptureId: captureId })
        expect(await repos.captureImageRepo.isKept(captureId)).toBe(true)
        expect(await decisionsOf(captureId)).toEqual([])

        const bare = await newCapture()
        await repos.pendingRepo.decide(await waiting(bare.runId, bare.captureId), 'rejected', undefined, { decision: { readId: 904_000_002, captureId: bare.captureId, runId: bare.runId, outcome: 'rejected', final: null, feeOverridden: false }, keepCaptureId: bare.captureId })
        expect((await decisionsOf(bare.captureId)).map((d) => d.outcome)).toEqual(['rejected'])
      })
    })
  })
})
