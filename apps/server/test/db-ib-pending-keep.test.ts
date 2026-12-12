import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { eq, sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import { reviewOf } from '../src/domain/ib/pending-review'
import type { NewIbFill, NewIbPending, NewIbVisionReview } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: IB decisions write a record and can keep the screenshot', () => {
  let repos: ReturnType<typeof getRepos>
  let db: Awaited<ReturnType<typeof getDb>>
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
      await repos.ibVisionReviewRepo.deleteFor(captureId)
    }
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
  const review = (runId: number, captureId: number, pendingFillId: number, outcome: 'confirmed' | 'rejected' = 'confirmed'): NewIbVisionReview => ({
    runId, captureId, pendingFillId, ticker: 'KEEP', outcome,
    detectedSide: 'buy', detectedShares: 3, detectedPrice: 451_000n, detectedFilledOn: '2026-11-03', detectedFee: null,
    finalSide: outcome === 'confirmed' ? 'buy' : null, finalShares: outcome === 'confirmed' ? 3 : null, finalPrice: outcome === 'confirmed' ? 451_500n : null,
    finalFilledOn: outcome === 'confirmed' ? '2026-11-03' : null, finalFee: outcome === 'confirmed' ? 3 : null, edited: true, feeOverridden: false,
  })
  const recordsOf = (captureId: number) => repos.ibVisionReviewRepo.listForCaptures([captureId])
  const kept = (captureId: number) => repos.captureImageRepo.isKept(captureId)
  const hasImage = async (captureId: number) => (await repos.captureImageRepo.existingIds([captureId])).has(captureId)

  test('confirm with keep writes the fill, the record and the flag, and reads them back', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    const fid = await repos.ibPendingRepo.confirm(run, id, fill(run), { review: review(run, cap, id), keep: true })
    expect(typeof fid).toBe('number')
    expect(await kept(cap)).toBe(true)
    const [rec] = await recordsOf(cap)
    expect(rec).toEqual({ ...review(run, cap, id), id: expect.any(Number), createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/) })
    expect(typeof rec!.detectedPrice).toBe('bigint')
    expect(await repos.ibFillRepo.listForRun(run)).toHaveLength(1)
  })

  test('confirm without keep writes the record and leaves the flag down', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await repos.ibPendingRepo.confirm(run, id, fill(run), { review: review(run, cap, id), keep: false })
    expect(await kept(cap)).toBe(false)
    expect(await recordsOf(cap)).toHaveLength(1)
  })

  test('a fill that cannot be stored rolls back the flip, the record and the flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await expect(repos.ibPendingRepo.confirm(run, id, fill(run, { shares: 2 ** 31 }), { review: review(run, cap, id), keep: true })).rejects.toThrow()
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await recordsOf(cap)).toEqual([])
    expect(await kept(cap)).toBe(false)
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('a record that cannot be stored (the unique index on the row) rolls back the flip, the fill and the flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await db.insert(s.ibVisionReviews).values(review(run, cap, id, 'rejected'))
    await expect(repos.ibPendingRepo.confirm(run, id, fill(run), { review: review(run, cap, id), keep: true })).rejects.toThrow()
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await kept(cap)).toBe(false)
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
    expect((await recordsOf(cap)).map((r) => r.outcome)).toEqual(['rejected'])
  })

  test('a closing that cannot be written (it comes after the record and the flag) rolls back the flip, the fill, the record and the flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    // `writeClosing` refuses a fill of another run, after the confirm's own writes.
    const foreign = { cycleId: 1, days: [], fills: [fill(run + 1)] }
    await expect(repos.ibPendingRepo.confirm(run, id, fill(run), { review: review(run, cap, id), keep: true, closing: foreign })).rejects.toThrow('was given a fill of run')
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await kept(cap)).toBe(false)
    expect(await recordsOf(cap)).toEqual([])
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  /** Polls until a statement on `capture_images` waits for a row lock (`innodb_trx` is server-wide, so it is filtered by the table), 5 s at most. The server keeps one snapshot of `innodb_trx` until 100 ms have passed with no read, so the polls are 150 ms apart: faster ones would keep reading the first, empty one. */
  async function waitForLockWait(): Promise<void> {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const [rows] = await db.execute(sql`SELECT COUNT(*) AS n FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_query LIKE '%capture_images%'`) as unknown as [{ n: number | string }[]]
      if (Number(rows[0]!.n) > 0) return
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    throw new Error('no transaction reached LOCK WAIT within 5 s')
  }

  /** Polls until `n` transactions wait for a row lock at once (any table), same cadence and limit as `waitForLockWait`. */
  async function waitForLockWaits(n: number): Promise<void> {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const [rows] = await db.execute(sql`SELECT COUNT(*) AS n FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT'`) as unknown as [{ n: number | string }[]]
      if (Number(rows[0]!.n) >= n) return
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    throw new Error(`fewer than ${n} transactions reached LOCK WAIT within 5 s`)
  }

  /** A kept screenshot with one decided row; a discard holds its image row open while `decide` runs on the second row, then commits and deletes both. */
  async function raceWithDiscard(decide: (run: number, cap: number, id: number) => Promise<unknown>) {
    const run = await newRun()
    const cap = await newCapture(run)
    const [first, second] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap)]) as [number, number]
    await repos.ibPendingRepo.reject(run, first, { review: review(run, cap, first, 'rejected'), keep: true })
    let held!: () => void
    let release!: () => void
    const holding = new Promise<void>((r) => { held = r })
    const gate = new Promise<void>((r) => { release = r })
    // What `ibVisionReviewRepo.discard` does, held open between its lock and its deletes.
    const discarding = db.transaction(async (tx) => {
      await tx.select({ keep: s.captureImages.keep }).from(s.captureImages).where(eq(s.captureImages.captureId, cap)).limit(1).for('update')
      held()
      await gate
      await tx.delete(s.ibVisionReviews).where(eq(s.ibVisionReviews.captureId, cap))
      await tx.delete(s.captureImages).where(eq(s.captureImages.captureId, cap))
    })
    await holding
    const deciding = decide(run, cap, second)
    await waitForLockWait()
    release()
    expect((await Promise.allSettled([discarding, deciding])).map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    return { run, cap, second }
  }

  test('a reject racing a discard of the same screenshot locks the image row first, as the discard does: no deadlock, and no record is left without its picture', async () => {
    const { run, cap, second } = await raceWithDiscard((r, c, id) => repos.ibPendingRepo.reject(r, id, { review: review(r, c, id, 'rejected'), keep: true }))
    expect((await repos.ibPendingRepo.get(run, second))!.status).toBe('rejected')
    expect(await hasImage(cap)).toBe(false)
    expect(await recordsOf(cap)).toEqual([])
  })

  test('a confirm racing a discard still books its fill and flips the row, and writes no record and no keep for the vanished screenshot', async () => {
    const { run, cap, second } = await raceWithDiscard((r, c, id) => repos.ibPendingRepo.confirm(r, id, fill(r), { review: review(r, c, id), keep: true }))
    expect((await repos.ibPendingRepo.get(run, second))!.status).toBe('confirmed')
    expect(await repos.ibFillRepo.listForRun(run)).toHaveLength(1)
    expect(await hasImage(cap)).toBe(false)
    expect(await recordsOf(cap)).toEqual([])
  })

  test('two "Confirm all" presses on different runs that share two screenshots in crossed order do not deadlock', async () => {
    const runA = await newRun()
    const runB = await newRun()
    const c1 = await newCapture(runA)
    const c2 = await newCapture(runA)
    // Run A ranks c1 then c2, run B ranks c2 then c1; the second row of each is held by a gate so both presses are inside their loops together.
    const [a1, a2] = await repos.ibPendingRepo.insertMany([row(runA, c1), row(runA, c2)]) as [number, number]
    const [b1, b2] = await repos.ibPendingRepo.insertMany([row(runB, c2), row(runB, c1)]) as [number, number]
    let held!: () => void
    let release!: () => void
    const holding = new Promise<void>((r) => { held = r })
    const gate = new Promise<void>((r) => { release = r })
    const gating = db.transaction(async (tx) => {
      await tx.select().from(s.ibPendingFills).where(eq(s.ibPendingFills.id, a2)).for('update')
      await tx.select().from(s.ibPendingFills).where(eq(s.ibPendingFills.id, b2)).for('update')
      held()
      await gate
    })
    await holding
    const press = (run: number, cs: [number, number], ids: [number, number]) =>
      repos.ibPendingRepo.confirmMany(run, ids.map((id, i) => ({ id, fill: fill(run), review: review(run, cs[i]!, id) })))
    const pressA = press(runA, [c1, c2], [a1, a2])
    const pressB = press(runB, [c2, c1], [b1, b2])
    await waitForLockWaits(2)
    release()
    const settled = await Promise.allSettled([gating, pressA, pressB])
    expect(settled.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled'])
    expect(await repos.ibFillRepo.listForRun(runA)).toHaveLength(2)
    expect(await repos.ibFillRepo.listForRun(runB)).toHaveLength(2)
    expect(await recordsOf(c1)).toHaveLength(2)
    expect(await recordsOf(c2)).toHaveLength(2)
  })

  test('confirm of a row that is not waiting writes no fill, no record and no flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await repos.ibPendingRepo.reject(run, id, { review: review(run, cap, id, 'rejected'), keep: false })
    expect(await repos.ibPendingRepo.confirm(run, id, fill(run), { review: review(run, cap, id), keep: true })).toBeNull()
    expect(await kept(cap)).toBe(false)
    expect(await recordsOf(cap)).toHaveLength(1)
    expect((await recordsOf(cap))[0]!.outcome).toBe('rejected')
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('a record that is not the row\'s throws before anything is written', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [a, b] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap)]) as [number, number]
    await expect(repos.ibPendingRepo.confirm(run, a, fill(run), { review: review(run, cap, b), keep: true })).rejects.toThrow('review of run')
    await expect(repos.ibPendingRepo.reject(run, a, { review: review(other, cap, a, 'rejected'), keep: true })).rejects.toThrow('review of run')
    await expect(repos.ibPendingRepo.confirmMany(run, [{ id: a, fill: fill(run), review: review(run, cap, b) }])).rejects.toThrow('review of run')
    expect((await repos.ibPendingRepo.get(run, a))!.status).toBe('pending')
    expect(await kept(cap)).toBe(false)
    expect(await recordsOf(cap)).toEqual([])
  })

  test('confirmMany writes one record per row, and none of them keeps the image', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap)]) as [number, number]
    const ids = await repos.ibPendingRepo.confirmMany(run, [
      { id: b, fill: fill(run, { shares: 4 }), review: review(run, cap, b) }, { id: a, fill: fill(run), review: review(run, cap, a) },
    ])
    expect(ids).toHaveLength(2)
    expect((await recordsOf(cap)).map((r) => r.pendingFillId)).toEqual([b, a])
    expect(await kept(cap)).toBe(false)
  })

  test('confirmMany rolls everything back when one row is not waiting, and when one fill cannot be stored', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b, c] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
    await repos.ibPendingRepo.reject(run, b, { review: review(run, cap, b, 'rejected'), keep: false })
    expect(await repos.ibPendingRepo.confirmMany(run, [
      { id: a, fill: fill(run), review: review(run, cap, a) }, { id: b, fill: fill(run), review: review(run, cap, b) }, { id: c, fill: fill(run), review: review(run, cap, c) },
    ])).toBeNull()
    await expect(repos.ibPendingRepo.confirmMany(run, [
      { id: a, fill: fill(run), review: review(run, cap, a) }, { id: c, fill: fill(run, { shares: 2 ** 31 }), review: review(run, cap, c) },
    ])).rejects.toThrow()
    expect((await repos.ibPendingRepo.listForRun(run, 'pending')).map((r) => r.id)).toEqual([a, c])
    expect((await recordsOf(cap)).map((r) => r.pendingFillId)).toEqual([b])
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('reject with keep writes the record and the flag; one that finds the row decided writes neither', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const other = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    expect(await repos.ibPendingRepo.reject(run, id, { review: review(run, cap, id, 'rejected'), keep: true })).toBe(true)
    expect(await kept(cap)).toBe(true)
    expect((await recordsOf(cap)).map((r) => [r.outcome, r.finalPrice])).toEqual([['rejected', null]])
    expect(await repos.ibPendingRepo.reject(run, id, { review: review(run, cap, id, 'rejected'), keep: true })).toBe(false)
    expect(await recordsOf(cap)).toHaveLength(1)
    const [id2] = await repos.ibPendingRepo.insertMany([row(run, other)]) as [number]
    const elsewhere = await newRun()
    expect(await repos.ibPendingRepo.reject(elsewhere, id2, { review: review(elsewhere, other, id2, 'rejected'), keep: true })).toBe(false)
    expect(await recordsOf(other)).toEqual([])
    expect(await kept(other)).toBe(false)
  })

  test('a record that cannot be stored (the unique index on the row) rolls back the reject, its flip and its flag', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await db.insert(s.ibVisionReviews).values(review(run, cap, id))
    await expect(repos.ibPendingRepo.reject(run, id, { review: review(run, cap, id, 'rejected'), keep: true })).rejects.toThrow()
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await kept(cap)).toBe(false)
    expect((await recordsOf(cap)).map((r) => r.outcome)).toEqual(['confirmed'])
  })

  test('a kept image is only flagged: its bytes are still there, and only the flagged capture changes', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const sibling = await newCapture(run)
    const [id] = await repos.ibPendingRepo.insertMany([row(run, cap)]) as [number]
    await repos.ibPendingRepo.reject(run, id, { review: review(run, cap, id, 'rejected'), keep: true })
    expect(await hasImage(cap)).toBe(true)
    expect(await kept(sibling)).toBe(false)
  })

  test('ibVisionReviewRepo: listForCaptures of nothing is empty, ascending by id; deleteFor removes one capture\'s records only', async () => {
    const run = await newRun()
    const a = await newCapture(run)
    const b = await newCapture(run)
    const [x, y, z] = await repos.ibPendingRepo.insertMany([row(run, a), row(run, a), row(run, b)]) as [number, number, number]
    for (const [cap, id] of [[a, x], [a, y], [b, z]] as const) await repos.ibPendingRepo.reject(run, id, { review: review(run, cap, id, 'rejected'), keep: false })
    expect(await repos.ibVisionReviewRepo.listForCaptures([])).toEqual([])
    expect((await repos.ibVisionReviewRepo.listForCaptures([b, a])).map((r) => r.pendingFillId)).toEqual([x, y, z])
    await repos.ibVisionReviewRepo.deleteFor(a)
    expect(await recordsOf(a)).toEqual([])
    expect(await recordsOf(b)).toHaveLength(1)
  })

  test('a row from before migration 0026 (the six read columns NULL) is read with nulls, and its kept record has no read values and is not edited', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [res] = await db.insert(s.ibPendingFills).values({ runId: run, captureId: cap, side: 'buy', shares: 3, price: 451_500n, fee: 7, filledOn: '2026-11-03', dateRead: true })
    const id = Number(res.insertId)
    const stored = (await repos.ibPendingRepo.get(run, id))!
    expect([stored.detectedSide, stored.detectedShares, stored.detectedPrice, stored.detectedFee, stored.detectedFilledOn, stored.detectedAt]).toEqual([null, null, null, null, null, null])
    const booked = fill(run, { fee: 9 })
    await repos.ibPendingRepo.confirm(run, id, booked, { review: reviewOf(stored, 'KEEP', 'confirmed', booked), keep: true })
    expect(await kept(cap)).toBe(true)
    const [rec] = await recordsOf(cap)
    expect(rec).toMatchObject({
      pendingFillId: id, outcome: 'confirmed', detectedSide: null, detectedShares: null, detectedPrice: null, detectedFilledOn: null, detectedFee: null,
      finalPrice: 451_500n, finalFee: 9, edited: false, feeOverridden: false,
    })
  })
})
