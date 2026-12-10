import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { eq } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import type { NewRunSplitAnswer } from '../src/domain/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('run split answers and asks (db)', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repo: ReturnType<typeof getRepos>['runSplitRepo']
  // the rows are keyed by run id; each test takes its own so that it reads only what it wrote
  let nextRun = 900_000 + (process.pid % 1000) * 100
  const runId = () => nextRun++

  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repo = getRepos(db).runSplitRepo
  })
  afterAll(async () => { await db.$client.end() })

  const answer = (run: number, over: Partial<NewRunSplitAnswer> = {}): NewRunSplitAnswer => ({
    runId: run, ticker: 'SOXL', effectiveOn: '2027-03-14', numerator: 1, denominator: 10, kind: 'confirmed',
    sharesAfter: 4, cashInLieuCents: 1240, sharesBefore: 45, stateBefore: null, ...over,
  })

  test('insert then listForRun, ascending by day then id, with a numeric createdAtMs', async () => {
    const run = runId()
    const late = await repo.insert(answer(run, { effectiveOn: '2027-06-01' }))
    const early = await repo.insert(answer(run, { effectiveOn: '2027-03-14' }))
    const rows = await repo.listForRun(run)
    expect(rows.map((r) => r.id)).toEqual([early, late])
    expect(rows[0]).toMatchObject({ runId: run, ticker: 'SOXL', effectiveOn: '2027-03-14', numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 4, cashInLieuCents: 1240, sharesBefore: 45, stateBefore: null })
    expect(typeof rows[0]!.createdAtMs).toBe('number')
    expect(Math.abs(rows[0]!.createdAtMs - Date.now())).toBeLessThan(10 * 60_000)
    expect(typeof rows[0]!.createdAt).toBe('string')
  })

  test('a duplicate (run, day) throws split-answered and writes nothing', async () => {
    const run = runId()
    await repo.insert(answer(run))
    const err = await repo.insert(answer(run, { kind: 'none', sharesAfter: null })).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'DomainError', kind: 'split-answered' })
    expect(await repo.listForRun(run)).toHaveLength(1)
  })

  test('stateBefore round-trips a 100 KB string, and cash in lieu 0 and 12340, and a null sharesAfter', async () => {
    const run = runId()
    const big = JSON.stringify({ pad: 'x'.repeat(100 * 1024) })
    await repo.insert(answer(run, { effectiveOn: '2027-01-04', stateBefore: big, cashInLieuCents: 0 }))
    await repo.insert(answer(run, { effectiveOn: '2027-01-05', kind: 'none', sharesAfter: null, cashInLieuCents: 12_340 }))
    const [a, b] = await repo.listForRun(run)
    expect(a!.stateBefore).toBe(big)
    expect(a!.stateBefore!.length).toBeGreaterThan(100 * 1024)
    expect(a!.cashInLieuCents).toBe(0)
    expect(b!.cashInLieuCents).toBe(12_340)
    expect(b!.sharesAfter).toBeNull()
    expect(b!.kind).toBe('none')
  })

  test('remove is true once, false after, and not for another run', async () => {
    const run = runId()
    const id = await repo.insert(answer(run))
    expect(await repo.remove(run + 50_000, id)).toBe(false)
    expect(await repo.remove(run, id)).toBe(true)
    expect(await repo.remove(run, id)).toBe(false)
    expect(await repo.listForRun(run)).toEqual([])
    // the day is free again
    await repo.insert(answer(run))
  })

  test('asked and markAsked are per run and day, and markAsked is idempotent', async () => {
    const run = runId()
    expect(await repo.asked(run, '2027-03-14')).toBe(false)
    await repo.markAsked(run, '2027-03-14')
    await repo.markAsked(run, '2027-03-14')
    expect(await repo.asked(run, '2027-03-14')).toBe(true)
    expect(await repo.asked(run, '2027-03-15')).toBe(false)
    expect(await repo.asked(run + 1, '2027-03-14')).toBe(false)
    const rows = await db.select().from(s.runSplitAsks).where(eq(s.runSplitAsks.runId, run))
    expect(rows).toHaveLength(1)
  })
})
