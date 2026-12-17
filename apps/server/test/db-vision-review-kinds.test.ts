import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import { freezeDecision } from '../src/domain/vision-records'
import type { PendingStrategy } from '../src/domain/vision-records-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// One Vision review page per strategy: each lists the kept captures of its own strategy only, and the limit counts those only.
describeIf('db integration: the Vision review listing of each strategy', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  // Every capture a test makes, with its image, goes after the test, a failing one too: st_test is shared.
  const made: number[] = []
  afterEach(async () => {
    for (const captureId of made.splice(0)) await repos.captureImageRepo.deleteFor(captureId)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`

  /** A kept (or not) capture with an image, a read by a call of the strategy and, when `decided`, a decision. */
  async function capture(strategy: PendingStrategy, keep: boolean, createdAt?: string, decided = true): Promise<{ runId: number; captureId: number }> {
    const u = uniq()
    const runId = strategy === 'mr'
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
    const visionCallId = await repos.visionCallRepo.insert({ source: 'telegram', purpose: 'read', strategy, runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + u })
    await db.execute(sql`UPDATE captures SET vision_call_id = ${visionCallId} WHERE id = ${captureId}`)
    const [readId] = await repos.captureReadRepo.insertMany([{
      visionCallId, captureId, position: 0, side: 'buy', ticker: 'KK', shares: 5, price: 1234567n, fee: null, filledOn: '2026-02-10', orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null,
    }]) as [number]
    if (decided) await db.transaction((tx) => freezeDecision(tx, { readId, captureId, runId, outcome: 'confirmed', final: { side: 'buy', shares: 6, price: 1234567n, filledOn: '2026-02-10', fee: 3, orderPrice: null }, feeOverridden: false }, false))
    return { runId, captureId }
  }
  const hasImage = async (captureId: number) => (await repos.captureImageRepo.existingIds([captureId])).has(captureId)
  const ids = (rows: { captureId: number }[]) => rows.map((r) => r.captureId)

  test('listKept counts each strategy\'s captures only, so the other strategy\'s newer ones push nothing out', async () => {
    // Newest first: ib3, mr3, ib2, mr2, ib1, mr1, and a kept image with no decision at all, newer than every one of them.
    const mine: Record<string, { runId: number; captureId: number }> = {}
    const stamps = [['mr1', 'mr', '2100-01-01'], ['ib1', 'ib', '2100-02-01'], ['mr2', 'mr', '2100-03-01'], ['ib2', 'ib', '2100-04-01'], ['mr3', 'mr', '2100-05-01'], ['ib3', 'ib', '2100-06-01']] as const
    for (const [name, strategy, day] of stamps) mine[name] = await capture(strategy, true, `${day} 00:00:00`)
    const bare = await capture('mr', true, '2100-07-01 00:00:00', false)
    const id = (name: string) => mine[name]!.captureId
    const ours = (rows: { captureId: number }[]) => ids(rows).filter((x) => Object.values(mine).some((m) => m.captureId === x))
    expect(ids(await repos.captureImageRepo.listKept('mr', 1))).toEqual([id('mr3')])
    expect(ids(await repos.captureImageRepo.listKept('mr', 2))).toEqual([id('mr3'), id('mr2')])
    expect(ids(await repos.captureImageRepo.listKept('ib', 1))).toEqual([id('ib3')])
    expect(ids(await repos.captureImageRepo.listKept('ib', 2))).toEqual([id('ib3'), id('ib2')])
    expect(ours(await repos.captureImageRepo.listKept('mr', 1000))).toEqual([id('mr3'), id('mr2'), id('mr1')])
    expect(ours(await repos.captureImageRepo.listKept('ib', 1000))).toEqual([id('ib3'), id('ib2'), id('ib1')])
    expect(ids(await repos.captureImageRepo.listKept('mr', 1000))).not.toContain(bare.captureId)
    expect(ids(await repos.captureImageRepo.listKept('ib', 1000))).not.toContain(bare.captureId)
  })

  test('listKept leaves out an unkept capture that has decisions, and keeps the listing shape', async () => {
    const unkept = await capture('ib', false)
    const kept = await capture('ib', true, '2100-08-01 00:00:00')
    const [entry] = await repos.captureImageRepo.listKept('ib', 1)
    expect(entry).toEqual({ captureId: kept.captureId, mime: 'image/png', byteLen: 3, createdAt: expect.any(String), model: 'm', promptVersion: 'abcdef012345', masked: false, sampleMarked: false })
    expect(ids(await repos.captureImageRepo.listKept('ib', 1000))).not.toContain(unkept.captureId)
  })

  test('listKept carries the call\'s model and prompt version, whether bands were applied and whether the capture is marked as a sample', async () => {
    const marked = await capture('ib', true, '2100-09-01 00:00:00')
    await db.execute(sql`UPDATE captures SET masked = 1, sample_marked_at = NOW() WHERE id = ${marked.captureId}`)
    const [entry] = await repos.captureImageRepo.listKept('ib', 1)
    expect(entry).toMatchObject({ captureId: marked.captureId, model: 'm', promptVersion: 'abcdef012345', masked: true, sampleMarked: true })
  })

  test('discard removes a kept capture\'s image only, whatever its strategy, and answers not-found for anything else', async () => {
    const mr = await capture('mr', true)
    const ib = await capture('ib', true)
    const unkept = await capture('mr', false)

    expect(await repos.captureImageRepo.discard(unkept.captureId)).toBe('not-found')
    expect(await repos.captureImageRepo.discard(2_000_000_000)).toBe('not-found')
    expect(await hasImage(unkept.captureId)).toBe(true)

    expect(await repos.captureImageRepo.discard(mr.captureId)).toBe('deleted')
    expect(await hasImage(mr.captureId)).toBe(false)
    expect(await hasImage(ib.captureId)).toBe(true)
    expect(await repos.captureImageRepo.discard(mr.captureId)).toBe('not-found')
    // the reads and decisions of the deleted card stay
    const reads = await repos.captureReadRepo.listForCaptures([mr.captureId])
    expect(reads).toHaveLength(1)
    expect((await repos.visionDecisionRepo.latestForReads([reads[0]!.id])).size).toBe(1)
  })

  test('discard answers rows-waiting while an IB row of the capture waits, and deletes once it is decided', async () => {
    const { runId, captureId } = await capture('ib', true)
    const [id] = await repos.ibPendingRepo.insertMany([{ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null }]) as [number]
    expect(await repos.captureImageRepo.discard(captureId)).toBe('rows-waiting')
    expect(await hasImage(captureId)).toBe(true)
    expect(await repos.ibPendingRepo.reject(runId, id, { record: { decision: null, keepCaptureId: null } })).toBe(true)
    expect(await repos.captureImageRepo.discard(captureId)).toBe('deleted')
    expect(await hasImage(captureId)).toBe(false)
  })
})
