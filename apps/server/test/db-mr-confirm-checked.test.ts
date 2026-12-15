import { describe, test, expect, beforeAll } from 'bun:test'
import { DomainError, emptyState } from '@st/core'
import { eq } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { visionReviews } from '../src/db/schema'
import { getRepos } from '../src/db/repos'
import { makeInTransaction } from '../src/db/transaction'
import { manualFill, type FillBookingDeps } from '../src/domain/booking'
import { deleteFillUnlocked, rebookFillUnlocked } from '../src/domain/recompute'
import { silentNotifier } from './booking-fakes'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const TODAY = '2026-11-15'

describeIf('db integration: MR writes in one transaction (inTransaction)', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  let inTransaction: ReturnType<typeof makeInTransaction>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    inTransaction = makeInTransaction(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`

  /** A run with two held buckets (fills `a` in bucket 0 and `b` in bucket 1), an open sell leg of each bucket and a waiting row. */
  async function setup() {
    const u = uniq()
    const ticker = 'T' + u.slice(-10)
    const runId = await repos.runRepo.create({
      strategyKey: 'mean-reversion', ticker, name: 'mrtx-' + u, poolCents: 1_000_000, costPpm: 10,
      initialRunState: { buckets: emptyState(10).buckets, cashCents: 1_000_000, closed: [], ages: {} },
    })
    const deps: FillBookingDeps = { repos, today: TODAY, notify: silentNotifier }
    await manualFill(runId, { side: 'buy', shares: 10, price: '56.06', filledOn: '2026-11-09', bucketIdx: 0 }, deps)
    await manualFill(runId, { side: 'buy', shares: 20, price: '50.00', filledOn: '2026-11-10', bucketIdx: 1 }, deps)
    const booked = await repos.fillRepo.listForRun(runId)
    const a = booked[0]!
    const b = booked[1]!
    await repos.orderRepo.insertMany([0, 1].map((bucketIdx) => ({ runId, tradeDate: '2026-11-11', kind: 'sell_loc' as const, bucketIdx, limitPrice: 600_000n, shares: 10, status: 'open' as const })))
    const pendingId = await repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker, shares: 1, price: 450_000n, fee: null, filledOn: '2026-11-10', status: 'pending' })
    const state = async () => ({
      run: await repos.runRepo.get(runId),
      loaded: await repos.bucketRepo.loadState(runId),
      fills: await repos.fillRepo.listForRun(runId),
      ledger: await repos.ledgerRepo.listForRun(runId),
      orders: await repos.orderRepo.listForRun(runId),
      pending: await repos.pendingRepo.get(pendingId),
      decisions: await db.select().from(visionReviews).where(eq(visionReviews.runId, runId)),
    })
    return { runId, a, b, pendingId, state }
  }

  test('inTransaction commits every write of fn', async () => {
    const s = await setup()
    const before = await s.state()
    await inTransaction(async (r) => {
      const deps = { repos: r, today: TODAY }
      await deleteFillUnlocked(s.runId, s.b.id, deps)
      await rebookFillUnlocked(s.runId, { fillId: s.a.id, shares: 10, priceStr: '55.00', feeCents: null }, deps)
      expect(await r.pendingRepo.decide(s.pendingId, 'rejected')).toBe(true)
    })
    const after = await s.state()
    expect(after.fills.map((f) => [f.id, f.price])).toEqual([[s.a.id, 550_000n]])
    expect(after.ledger.length).toBe(before.ledger.length + 2)
    expect(after.orders.filter((o) => o.bucketIdx === 1).map((o) => o.status)).toEqual(['cancelled'])
    expect(after.orders.filter((o) => o.bucketIdx === 0).map((o) => o.status)).toEqual(['open'])
    expect(after.pending?.status).toBe('rejected')
    expect(after.run?.stateJson).not.toBe(before.run?.stateJson)
  })

  test('a refused third step leaves state, fills, ledger, orders and pending rows as they were', async () => {
    const s = await setup()
    const before = await s.state()
    let inside: Awaited<ReturnType<typeof s.state>> | undefined
    const refused = inTransaction(async (r) => {
      const deps = { repos: r, today: TODAY }
      await deleteFillUnlocked(s.runId, s.b.id, deps)
      await rebookFillUnlocked(s.runId, { fillId: s.a.id, shares: 12, priceStr: '55.00', feeCents: null }, deps)
      await r.pendingRepo.decide(s.pendingId, 'confirmed')
      // the steps wrote, and only inside the transaction: a read on another connection still sees the day as it was
      inside = { ...(await s.state()) }
      expect((await r.fillRepo.listForRun(s.runId)).map((f) => f.id)).toEqual([s.a.id])
      expect((await r.orderRepo.listForRun(s.runId)).filter((o) => o.status === 'cancelled').length).toBe(1)
      throw new DomainError('no-empty-bucket')
    })
    await expect(refused).rejects.toMatchObject({ kind: 'no-empty-bucket' })
    expect(inside).toEqual(before)
    const after = await s.state()
    expect(after.fills).toEqual(before.fills)
    expect(after.ledger).toEqual(before.ledger)
    expect(after.orders).toEqual(before.orders)
    expect(after.pending).toEqual(before.pending)
    expect(after.run).toEqual(before.run)
    expect(after.loaded).toEqual(before.loaded)
    expect(after.decisions).toEqual([])
  })

  test('a repository\'s own transaction inside fn rolls back with it', async () => {
    const s = await setup()
    const before = await s.state()
    const record = { decision: { readId: 904_000_000 + seq, captureId: 1, runId: s.runId, outcome: 'confirmed' as const, final: null, feeOverridden: false }, keepCaptureId: null }
    await expect(inTransaction(async (r) => {
      expect(await r.pendingRepo.decide(s.pendingId, 'confirmed', undefined, record)).toBe(true)
      expect((await r.pendingRepo.listPending()).some((p) => p.id === s.pendingId)).toBe(false)
      throw new DomainError('no-empty-bucket')
    })).rejects.toBeInstanceOf(DomainError)
    const after = await s.state()
    expect(after.pending?.status).toBe('pending')
    expect(after.decisions).toEqual([])
    expect(after).toEqual(before)
  })
})
