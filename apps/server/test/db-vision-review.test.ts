import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import { NO_SNAPSHOT } from './booking-fakes'
import { freezeDecision } from '../src/domain/vision-records'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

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
    /** A call of the strategy, one read of the capture and a decision on it. */
    async function decided(runId: number, captureId: number, strategy: 'mr' | 'ib' | 'vr' = 'mr') {
      const visionCallId = await repos.visionCallRepo.insert({ source: 'telegram', purpose: 'read', strategy, runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + captureId + Math.random().toString(36).slice(2) })
      await db.execute(sql`UPDATE captures SET vision_call_id = ${visionCallId} WHERE id = ${captureId}`)
      const [readId] = await repos.captureReadRepo.insertMany([{
        visionCallId, captureId, position: 0, side: 'buy', ticker: 'VV', shares: 5, price: 1234567n, fee: null, filledOn: '2026-02-10', orderType: null, orderPrice: null, orderPriceRead: false,
        orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null,
      }]) as [number]
      await db.transaction((tx) => freezeDecision(tx, { readId, captureId, runId, outcome: 'rejected', final: null, feeOverridden: false }, false))
      return readId
    }

    test('captureImageRepo: insertIgnore stores once, second call reports false and keeps the original bytes', async () => {
      const { captureId } = await newCapture()
      expect(await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('one'), byteLen: 3 })).toBe(true)
      expect(await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/jpeg', bytes: Buffer.from('two'), byteLen: 3 })).toBe(false)
      const got = (await repos.captureImageRepo.getBytes(captureId))!
      expect(got.mime).toBe('image/png')
      expect(Buffer.isBuffer(got.bytes)).toBe(true)
      expect(got.bytes.equals(Buffer.from('one'))).toBe(true)
    })

    test('captureImageRepo: bytes round trip binary content intact', async () => {
      const { captureId } = await newCapture()
      const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
      await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/jpeg', bytes, byteLen: bytes.length })
      expect((await repos.captureImageRepo.getBytes(captureId))!.bytes.equals(bytes)).toBe(true)
      expect(await repos.captureImageRepo.getBytes(2_000_000_000)).toBeNull()
    })

    test('captureImageRepo: setKeep then deleteFor', async () => {
      const { runId, captureId } = await newCapture()
      await decided(runId, captureId)
      await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
      expect((await repos.captureImageRepo.listKept('mr', 1000)).some((r) => r.captureId === captureId)).toBe(false)
      expect(await repos.captureImageRepo.isKept(captureId)).toBe(false)
      await repos.captureImageRepo.setKeep(captureId)
      expect(await repos.captureImageRepo.isKept(captureId)).toBe(true)
      const kept = (await repos.captureImageRepo.listKept('mr', 1000)).find((r) => r.captureId === captureId)
      expect(kept).toEqual({ captureId, mime: 'image/png', byteLen: 4, createdAt: expect.any(String), model: expect.any(String), promptVersion: expect.any(String), masked: false, sampleMarked: false })
      expect(kept).not.toHaveProperty('bytes')
      expect((await repos.captureImageRepo.listKept('mr', 1000)).some((r) => r.captureId === captureId)).toBe(true)
      await repos.captureImageRepo.deleteFor(captureId)
      expect(await repos.captureImageRepo.getBytes(captureId)).toBeNull()
    })

    test('captureImageRepo: listKept is newest first, ties broken by capture id, and the limit drops the oldest', async () => {
      const [a, b, c] = [await newCapture(), await newCapture(), await newCapture()]
      const stamps = [[a, '2098-01-01 00:00:00'], [b, '2099-01-01 00:00:00'], [c, '2099-01-01 00:00:00']] as const
      for (const [cap] of stamps) {
        await repos.captureImageRepo.insertIgnore({ captureId: cap.captureId, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 })
        await decided(cap.runId, cap.captureId)
      }
      try {
        for (const [cap, at] of stamps) {
          await repos.captureImageRepo.setKeep(cap.captureId)
          await db.execute(sql`UPDATE capture_images SET created_at = ${at} WHERE capture_id = ${cap.captureId}`)
        }
        const expected = [Math.max(b.captureId, c.captureId), Math.min(b.captureId, c.captureId), a.captureId]
        expect((await repos.captureImageRepo.listKept('mr', 1000)).map((r) => r.captureId).filter((id: number) => expected.includes(id))).toEqual(expected)
        // 2099 rows outrank anything a sibling test left behind, so the top two are exactly ours.
        expect((await repos.captureImageRepo.listKept('mr', 2)).map((r) => r.captureId)).toEqual(expected.slice(0, 2))
      } finally {
        for (const cap of [a, b, c]) await repos.captureImageRepo.deleteFor(cap.captureId)
      }
    })

    test('captureImageRepo: existingIds reports only captures that have bytes', async () => {
      const a = await newCapture()
      const b = await newCapture()
      await repos.captureImageRepo.insertIgnore({ captureId: a.captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
      expect([...(await repos.captureImageRepo.existingIds([a.captureId, b.captureId, 2_000_000_000]))]).toEqual([a.captureId])
      expect((await repos.captureImageRepo.existingIds([])).size).toBe(0)
    })

    test('captureImageRepo: keptIds reports only kept images among the ids asked for', async () => {
      const kept = await newCapture()
      const unkept = await newCapture()
      const noImage = await newCapture()
      for (const c of [kept, unkept]) await repos.captureImageRepo.insertIgnore({ captureId: c.captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
      try {
        await repos.captureImageRepo.setKeep(kept.captureId)
        expect([...(await repos.captureImageRepo.keptIds([kept.captureId, unkept.captureId, noImage.captureId, 2_000_000_000]))]).toEqual([kept.captureId])
        expect((await repos.captureImageRepo.keptIds([])).size).toBe(0)
      } finally {
        for (const c of [kept, unkept]) await repos.captureImageRepo.deleteFor(c.captureId)
      }
    })

    test('pending_fills snapshot columns round trip, detectedAt null on rows without a snapshot', async () => {
      const { runId, captureId } = await newCapture()
      const legacy = await repos.pendingRepo.insert({ runId, captureId, bucketIdx: null, side: 'buy', ticker: 'V', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', status: 'pending', ...NO_SNAPSHOT })
      const snap = await repos.pendingRepo.insert({
        runId, captureId, bucketIdx: null, side: 'buy', ticker: 'V', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', status: 'pending',
        detectedSide: 'buy', detectedShares: 1, detectedPrice: 100n, detectedFilledOn: null, detectedFee: null, detectedAt: '2026-02-10 12:00:00',
      })
      const l = (await repos.pendingRepo.get(legacy))!
      const s = (await repos.pendingRepo.get(snap))!
      expect(l.detectedAt).toBeNull()
      expect(l.detectedSide).toBeNull()
      expect(s).toMatchObject({ detectedSide: 'buy', detectedShares: 1, detectedPrice: 100n, detectedFilledOn: null, detectedFee: null })
      expect(s.detectedAt).not.toBeNull()
    })

    test('decide stores the fee override on the row', async () => {
      const { runId, captureId } = await newCapture()
      const id = await repos.pendingRepo.insert({ runId, captureId, bucketIdx: null, side: 'buy', ticker: 'V', shares: 1, price: 100n, fee: 5, filledOn: '2026-02-10', status: 'pending', ...NO_SNAPSHOT })
      expect(await repos.pendingRepo.decide(id, 'confirmed', { side: 'buy', shares: 1, price: 100n, fee: 0, filledOn: '2026-02-10', bucketIdx: 0, feeOverride: 'cleared' })).toBe(true)
      expect(await selectRows(sql`select fee_override from mr_pending_fills where id = ${id}`)).toEqual([{ fee_override: 'cleared' }])
    })

    // The flip, the decision and the keep flag are one transaction (MR's confirm and reject).
    describe('pendingRepo.decide with a record', () => {
      const waiting = async (runId: number, captureId: number) => repos.pendingRepo.insert({ runId, captureId, bucketIdx: null, side: 'buy', ticker: 'V', shares: 1, price: 100n, fee: null, filledOn: '2026-02-10', status: 'pending', ...NO_SNAPSHOT })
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

      test('a decision with no read (null) still raises the keep flag', async () => {
        const { runId, captureId } = await newCapture()
        await repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('abcd'), byteLen: 4 })
        const id = await waiting(runId, captureId)
        await repos.pendingRepo.decide(id, 'rejected', undefined, { decision: null, keepCaptureId: captureId })
        expect(await repos.captureImageRepo.isKept(captureId)).toBe(true)
        expect(await decisionsOf(captureId)).toEqual([])
      })

      test('a decision is written whether or not the image is stored', async () => {
        const { runId, captureId } = await newCapture()
        const id = await waiting(runId, captureId)
        await repos.pendingRepo.decide(id, 'rejected', undefined, { decision: { readId: 904_000_002, captureId, runId, outcome: 'rejected', final: null, feeOverridden: false }, keepCaptureId: captureId })
        expect((await decisionsOf(captureId)).map((d) => d.outcome)).toEqual(['rejected'])
      })
    })
  })
})
