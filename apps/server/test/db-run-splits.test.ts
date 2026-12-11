import { describe, test, expect, beforeAll, afterAll } from 'bun:test'
import { eq } from 'drizzle-orm'
import { emptyState, type RunState } from '@st/core'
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

  test('an insert error that is not a duplicate day is rethrown as it is', async () => {
    const run = runId()
    // a ticker over the column's 16 characters: the database refuses it, which is no split-answered
    const err = await repo.insert(answer(run, { ticker: 'X'.repeat(40) })).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toMatchObject({ name: 'DomainError' })
    expect(await repo.listForRun(run)).toEqual([])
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

  test('a null ratio of a none or auto answer round-trips as null; a readable one is unchanged', async () => {
    const run = runId()
    await repo.insert(answer(run, { effectiveOn: '2027-01-04', kind: 'none', sharesAfter: null, numerator: null, denominator: null, cashInLieuCents: 0 }))
    await repo.insert(answer(run, { effectiveOn: '2027-01-11', kind: 'auto', sharesAfter: 0, sharesBefore: 0, numerator: null, denominator: null, cashInLieuCents: 0 }))
    await repo.insert(answer(run, { effectiveOn: '2027-01-18', kind: 'edited', numerator: 7, denominator: 10 }))
    const rows = await repo.listForRun(run)
    expect(rows.map((r) => [r.numerator, r.denominator])).toEqual([[null, null], [null, null], [7, 10]])
    expect(rows.map((r) => r.kind)).toEqual(['none', 'auto', 'edited'])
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

  describe('insertWithState', () => {
    const ledgerOf = (run: number) => (id: number) => ({ runId: run, kind: 'split', amountCents: 1240, ref: JSON.stringify({ answerId: id }) })
    const newRun = () => getRepos(db).runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SOXL', name: `split-${Date.now()}-${nextRun++}`, poolCents: 1000, costPpm: 10 })

    test('stores the answer, the state and the ledger row together', async () => {
      const run = await newRun()
      const repos = getRepos(db)
      const state: RunState = { ...emptyState(2), cashCents: 2240 }
      const id = await repo.insertWithState(answer(run), state, ledgerOf(run))
      expect((await repo.listForRun(run)).map((r) => r.id)).toEqual([id])
      expect((await repos.bucketRepo.loadState(run)).cashCents).toBe(2240)
      expect(await repos.ledgerRepo.listForRun(run)).toMatchObject([{ kind: 'split', amountCents: 1240, ref: JSON.stringify({ answerId: id }) }])
    })

    test('a null ledger row books nothing', async () => {
      const run = await newRun()
      await repo.insertWithState(answer(run, { cashInLieuCents: 0 }), emptyState(2), () => null)
      expect(await getRepos(db).ledgerRepo.listForRun(run)).toEqual([])
    })

    test('a failing state write leaves no answer, no ledger row and the old state', async () => {
      const run = await newRun()
      const repos = getRepos(db)
      // shares: null violates NOT NULL on mr_buckets.shares, after the answer and the ledger row were written
      const bad = { ...emptyState(1), cashCents: 9999 } as RunState
      bad.buckets[0] = { index: 0, state: 'held', shares: null as unknown as number, buyPrice: 100n, buyFeeCents: 0, filledOn: '2026-02-09' }
      await expect(repo.insertWithState(answer(run), bad, ledgerOf(run))).rejects.toThrow()
      expect(await repo.listForRun(run)).toEqual([])
      expect(await repos.ledgerRepo.listForRun(run)).toEqual([])
      expect((await repos.bucketRepo.loadState(run)).cashCents).toBe(1000)
    })

    // the answer insert is the first statement, so the duplicate stops there; the test above shows the rollback of later writes
    test('a duplicate day is split-answered and leaves the state and the ledger as they were', async () => {
      const run = await newRun()
      const repos = getRepos(db)
      await repo.insert(answer(run))
      const err = await repo.insertWithState(answer(run), { ...emptyState(2), cashCents: 5 }, ledgerOf(run)).catch((e: unknown) => e)
      expect(err).toMatchObject({ name: 'DomainError', kind: 'split-answered' })
      expect((await repos.bucketRepo.loadState(run)).cashCents).toBe(1000)
      expect(await repos.ledgerRepo.listForRun(run)).toEqual([])
    })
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
