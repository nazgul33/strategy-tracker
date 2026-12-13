import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { decide, decideReject, decisionFor, readIdOf } from './ib-review-fixture'
import type { NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: IB decisions write a decision and can keep the screenshot', () => {
  let repos: ReturnType<typeof getRepos>
  let db: Awaited<ReturnType<typeof getDb>>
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
  const newRun = () => {
    const u = uniq()
    return repos.ibRunRepo.create({
      ticker: 'K' + u.slice(-10), name: 'ib-keep-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
  /** A capture with its screenshot stored. */
  const newCapture = async (runId: number) => {
    const id = (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + uniq(), status: 'parsed' })).id!
    made.push(id)
    await repos.captureImageRepo.insertIgnore({ captureId: id, mime: 'image/png', bytes: Buffer.from('png'), byteLen: 3 })
    return id
  }
  const row = (runId: number, captureId: number, over: Partial<NewIbPending> = {}): NewIbPending =>
    ({ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
  const fill = (runId: number, over: Partial<NewIbFill> = {}): NewIbFill =>
    ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', orderKind: null, orderPrice: null, ...over })
  /** The decisions written for a capture, oldest first. */
  const decisionsOf = async (captureId: number) => {
    const [rows] = await db.execute(sql`select read_id as readId, outcome, run_id as runId from vision_reviews where capture_id = ${captureId} order by id`) as unknown as [{ readId: number; outcome: string; runId: number }[], unknown]
    return rows
  }
  const kept = (captureId: number) => repos.captureImageRepo.isKept(captureId)
  const hasImage = async (captureId: number) => (await repos.captureImageRepo.existingIds([captureId])).has(captureId)

  test('confirm with keep writes the fill, the decision and the flag, and reads them back', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    const final = { side: 'buy' as const, shares: 3, price: 451_500n, filledOn: '2026-11-03', fee: 3, orderPrice: 440_000n }
    const fid = await repos.ibPendingRepo.confirm(run, id, fill(run), { record: { decision: { ...decisionFor(run, id, cap), final, feeOverridden: true }, keepCaptureId: cap } })
    expect(typeof fid).toBe('number')
    expect(await kept(cap)).toBe(true)
    const stored = (await repos.visionDecisionRepo.latestForReads([readIdOf(id)])).get(readIdOf(id))!
    expect(stored).toMatchObject({ readId: readIdOf(id), captureId: cap, runId: run, outcome: 'confirmed', feeOverridden: true, final })
    expect(typeof stored.final!.price).toBe('bigint')
    expect(await repos.ibFillRepo.listForRun(run)).toHaveLength(1)
  })

  test('confirm without keep writes the decision and leaves the flag down', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await repos.ibPendingRepo.confirm(run, id, fill(run), decide(run, id, cap, false))
    expect(await kept(cap)).toBe(false)
    expect(await decisionsOf(cap)).toHaveLength(1)
  })

  test('a row with no read has no decision to write: its keep flag is still raised', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await repos.ibPendingRepo.confirm(run, id, fill(run), { record: { decision: null, keepCaptureId: cap } })
    expect(await kept(cap)).toBe(true)
    expect(await decisionsOf(cap)).toEqual([])
  })

  test('a fill that cannot be stored rolls back the flip, the decision and the flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await expect(repos.ibPendingRepo.confirm(run, id, fill(run, { shares: 2 ** 31 }), decide(run, id, cap, true))).rejects.toThrow()
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await decisionsOf(cap)).toEqual([])
    expect(await kept(cap)).toBe(false)
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('a decision that cannot be written (no read id) rolls back the flip, the fill and the flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    const broken = { ...decisionFor(run, id, cap), readId: null as unknown as number }
    await expect(repos.ibPendingRepo.confirm(run, id, fill(run), { record: { decision: broken, keepCaptureId: cap } })).rejects.toThrow()
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await kept(cap)).toBe(false)
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('a closing that cannot be written (it comes after the decision and the flag) rolls back the flip, the fill, the decision and the flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    // `writeClosing` refuses a fill of another run, after the confirm's own writes.
    const foreign = { cycleId: 1, days: [], fills: [fill(run + 1)] }
    await expect(repos.ibPendingRepo.confirm(run, id, fill(run), { ...decide(run, id, cap, true), closing: foreign })).rejects.toThrow('was given a fill of run')
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await kept(cap)).toBe(false)
    expect(await decisionsOf(cap)).toEqual([])
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('a decision is written whether or not the screenshot is still stored, and a keep for a missing image raises nothing', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [first, second] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap)]) as [number, number]
    await repos.ibPendingRepo.reject(run, first, decideReject(run, first, cap, true))
    expect(await repos.captureImageRepo.discard(cap)).toBe('deleted')
    expect(await repos.ibPendingRepo.reject(run, second, decideReject(run, second, cap, true))).toBe(true)
    expect((await repos.ibPendingRepo.get(run, second))!.status).toBe('rejected')
    expect(await hasImage(cap)).toBe(false)
    expect((await decisionsOf(cap)).map((d) => d.readId)).toEqual([readIdOf(first), readIdOf(second)])
  })

  test('two "Confirm all" presses on different runs that share two screenshots in crossed order both finish', async () => {
    const runA = await newRun()
    const runB = await newRun()
    const c1 = await newCapture(runA)
    const c2 = await newCapture(runA)
    const [a1, a2] = await repos.ibPendingRepo.insertMany([row(runA, c1), row(runA, c2)]) as [number, number]
    const [b1, b2] = await repos.ibPendingRepo.insertMany([row(runB, c2), row(runB, c1)]) as [number, number]
    const press = (run: number, cs: [number, number], ids: [number, number]) =>
      repos.ibPendingRepo.confirmMany(run, ids.map((id, i) => ({ id, fill: fill(run), decision: decisionFor(run, id, cs[i]!) })))
    const settled = await Promise.allSettled([press(runA, [c1, c2], [a1, a2]), press(runB, [c2, c1], [b1, b2])])
    expect(settled.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect(await repos.ibFillRepo.listForRun(runA)).toHaveLength(2)
    expect(await repos.ibFillRepo.listForRun(runB)).toHaveLength(2)
    expect(await decisionsOf(c1)).toHaveLength(2)
    expect(await decisionsOf(c2)).toHaveLength(2)
  })

  test('confirm of a row that is not waiting writes no fill, no decision and no flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await repos.ibPendingRepo.reject(run, id, decideReject(run, id, cap, false))
    expect(await repos.ibPendingRepo.confirm(run, id, fill(run), decide(run, id, cap, true))).toBeNull()
    expect(await kept(cap)).toBe(false)
    expect((await decisionsOf(cap)).map((d) => d.outcome)).toEqual(['rejected'])
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('a decision of another run throws before anything is written', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [a] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await expect(repos.ibPendingRepo.confirm(run, a, fill(run), decide(other, a, cap, true))).rejects.toThrow('decision of run')
    await expect(repos.ibPendingRepo.reject(run, a, decideReject(other, a, cap, true))).rejects.toThrow('decision of run')
    await expect(repos.ibPendingRepo.confirmMany(run, [{ id: a, fill: fill(run), decision: decisionFor(other, a, cap) }])).rejects.toThrow('decision of run')
    expect((await repos.ibPendingRepo.get(run, a))!.status).toBe('pending')
    expect(await kept(cap)).toBe(false)
    expect(await decisionsOf(cap)).toEqual([])
  })

  test('confirmMany writes one decision per row (a row with no read none), and none of them keeps the image', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b, c] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
    const ids = await repos.ibPendingRepo.confirmMany(run, [
      { id: b, fill: fill(run, { shares: 4 }), decision: decisionFor(run, b, cap) }, { id: a, fill: fill(run), decision: decisionFor(run, a, cap) }, { id: c, fill: fill(run), decision: null },
    ])
    expect(ids).toHaveLength(3)
    expect((await decisionsOf(cap)).map((d) => d.readId)).toEqual([readIdOf(b), readIdOf(a)])
    expect(await kept(cap)).toBe(false)
  })

  test('confirmMany rolls everything back when one row is not waiting, and when one fill cannot be stored', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b, c] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
    await repos.ibPendingRepo.reject(run, b, decideReject(run, b, cap, false))
    expect(await repos.ibPendingRepo.confirmMany(run, [
      { id: a, fill: fill(run), decision: decisionFor(run, a, cap) }, { id: b, fill: fill(run), decision: decisionFor(run, b, cap) }, { id: c, fill: fill(run), decision: decisionFor(run, c, cap) },
    ])).toBeNull()
    await expect(repos.ibPendingRepo.confirmMany(run, [
      { id: a, fill: fill(run), decision: decisionFor(run, a, cap) }, { id: c, fill: fill(run, { shares: 2 ** 31 }), decision: decisionFor(run, c, cap) },
    ])).rejects.toThrow()
    expect((await repos.ibPendingRepo.listForRun(run, 'pending')).map((r) => r.id)).toEqual([a, c])
    expect((await decisionsOf(cap)).map((d) => d.readId)).toEqual([readIdOf(b)])
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('reject with keep writes the decision and the flag; one that finds the row decided writes neither', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const other = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    expect(await repos.ibPendingRepo.reject(run, id, decideReject(run, id, cap, true))).toBe(true)
    expect(await kept(cap)).toBe(true)
    expect((await decisionsOf(cap)).map((d) => d.outcome)).toEqual(['rejected'])
    expect(await repos.ibPendingRepo.reject(run, id, decideReject(run, id, cap, true))).toBe(false)
    expect(await decisionsOf(cap)).toHaveLength(1)
    const [id2] = await repos.ibPendingRepo.insertMany([row(run, other)]) as [number]
    const elsewhere = await newRun()
    expect(await repos.ibPendingRepo.reject(elsewhere, id2, decideReject(elsewhere, id2, other, true))).toBe(false)
    expect(await decisionsOf(other)).toEqual([])
    expect(await kept(other)).toBe(false)
  })

  test('a kept image is only flagged: its bytes are still there, and only the flagged capture changes', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const sibling = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await repos.ibPendingRepo.reject(run, id, decideReject(run, id, cap, true))
    expect(await hasImage(cap)).toBe(true)
    expect(await kept(sibling)).toBe(false)
  })
})
