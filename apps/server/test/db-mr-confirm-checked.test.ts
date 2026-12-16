import { describe, test, expect, beforeAll } from 'bun:test'
import { DomainError, emptyState } from '@st/core'
import { eq } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { mrPendingFills as pendingTable, visionReviews } from '../src/db/schema'
import type { RawFill } from '@st/ingest'
import { getRepos } from '../src/db/repos'
import { makeInTransaction } from '../src/db/transaction'
import { ingestCapture, manualFill, type FillBookingDeps, type PendingFillRow } from '../src/domain/booking'
import { confirmCheckedMr, type MrPressDeps } from '../src/domain/mr-confirm-checked'
import { mrRunGroups } from '../src/domain/mr-pending-view'
import type { PressBody } from '../src/domain/pending-press'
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

  describe('the MR press', () => {
    const PRESS_TODAY = '2026-11-15'
    const png = (tag: string) => ({ base64: Buffer.from(`${tag}-${uniq()}`).toString('base64'), mime: 'image/png' })
    const call = (fills: readonly RawFill[]) => repos.visionCallRepo.insert({
      source: 'telegram', purpose: 'read', strategy: 'mr', runId: null, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: fills.length, ms: 5, imageHash: 'h' + uniq(),
    }).then((id) => ({ id, positionOf: (f: RawFill) => fills.indexOf(f) }))

    async function pressSetup() {
      const u = uniq()
      const ticker = 'P' + u.slice(-9)
      const runId = await repos.runRepo.create({
        strategyKey: 'mean-reversion', ticker, name: 'mrpress-' + u, poolCents: 10_000_000, costPpm: 0,
        initialRunState: { buckets: emptyState(10).buckets, cashCents: 10_000_000, closed: [], ages: {} },
      })
      const deps: MrPressDeps = { repos, today: PRESS_TODAY, notify: silentNotifier, inTransaction, defaultCostPpm: 700 }
      const book = async (side: 'buy' | 'sell', shares: number, price: string, filledOn: string, bucketIdx?: number) => {
        await manualFill(runId, { side, shares, price, fee: '0.00', filledOn, ...(bucketIdx !== undefined ? { bucketIdx } : {}) }, deps)
        return (await repos.fillRepo.listForRun(runId)).at(-1)!.id
      }
      const shot = async (fills: RawFill[]) => {
        const out = await ingestCapture(runId, png('press'), { ok: true, fills }, { ...deps, call: await call(fills) }) as { pending: PendingFillRow[] }
        return out.pending.map((p) => p.id)
      }
      const run = async () => (await repos.runRepo.get(runId))!
      const bodyOf = async (ticks: Record<string, { take?: { key: string; bucketIdx?: number }[]; delete?: string[] }>): Promise<PressBody> => ({
        groups: (await mrRunGroups(await run(), deps)).filter((g) => ticks[g.key] !== undefined || g.lines.some((l) => l.kind === 'same')).map((g) => ({
          day: g.day, side: g.side, version: g.version, settle: null, take: ticks[g.key]?.take ?? [], delete: ticks[g.key]?.delete ?? [], keep: [],
        })),
        accept: null,
      })
      const state = async () => ({
        run: await repos.runRepo.get(runId), loaded: await repos.bucketRepo.loadState(runId), fills: await repos.fillRepo.listForRun(runId), ledger: await repos.ledgerRepo.listForRun(runId),
        orders: await repos.orderRepo.listForRun(runId), pending: (await db.select().from(pendingTable).where(eq(pendingTable.runId, runId))),
        decisions: await db.select().from(visionReviews).where(eq(visionReviews.runId, runId)),
      })
      return { runId, ticker, deps, book, shot, bodyOf, state }
    }

    test('a day refused at its booking step leaves its deletes and replaces unwritten', async () => {
      const s = await pressSetup()
      await s.book('buy', 10, '56.06', '2026-11-09', 0)
      const replaced = await s.book('buy', 20, '50.00', '2026-11-10', 1)
      const gone = await s.book('buy', 5, '80.00', '2026-11-10', 2)
      const [buyRow, sellRow] = await s.shot([
        { side: 'buy', ticker: s.ticker, shares: 21, price: '51.00', fee: '0.00', date: '2026-11-10' },
        { side: 'sell', ticker: s.ticker, shares: 5, price: '70.00', fee: '0.00', date: '2026-11-10' },
      ])
      const before = await s.state()
      const body = await s.bodyOf({
        '2026-11-10:buy': { take: [{ key: `L${buyRow}` }], delete: [`R${replaced}`, `R${gone}`] },
        '2026-11-10:sell': { take: [{ key: `L${sellRow}` }] },
      })

      const res = await confirmCheckedMr(s.runId, body, s.deps)

      // two held buckets and no order of the sell's: the booking step refuses it, and the delete and the replace before it are unwritten
      expect(res.days).toMatchObject([{ status: 'refused', error: 'choose-bucket', booked: 0, deleted: 0, applied: 0 }])
      expect(res.days[0]!.refused.find((r) => r.error === 'choose-bucket')!.key).toBe(`L${sellRow}`)
      expect(await s.state()).toEqual(before)
    })

    test('a full press writes the delete, the replace, the booking and the clear together, with the row\'s order type and price on the replaced fill', async () => {
      const s = await pressSetup()
      await s.book('buy', 10, '100.00', '2026-11-02', 0)
      const [sellRow, buyRow, sameRow] = await s.shot([
        { side: 'sell', ticker: s.ticker, shares: 6, price: '103.00', fee: '1.50', date: '2026-11-10', orderType: '매도/LOC', orderPrice: '103.00', orderedShares: 6, orderTime: '09:31:02' },
        { side: 'buy', ticker: s.ticker, shares: 3, price: '90.00', fee: '0.00', date: '2026-11-10' },
        { side: 'buy', ticker: s.ticker, shares: 2, price: '70.00', fee: '0.00', date: '2026-11-10' },
      ])
      const replaced = await s.book('sell', 4, '102.00', '2026-11-10')
      const same = await s.book('buy', 2, '70.00', '2026-11-10', 3)
      const gone = await s.book('buy', 5, '10.00', '2026-11-10', 5)
      const sameFill = (await repos.fillRepo.listForRun(s.runId)).find((f) => f.id === same)!
      const body = await s.bodyOf({
        '2026-11-10:buy': { take: [{ key: `L${buyRow}` }], delete: [`R${gone}`] },
        '2026-11-10:sell': { take: [{ key: `L${sellRow}` }], delete: [`R${replaced}`] },
      })

      const res = await confirmCheckedMr(s.runId, body, s.deps)

      expect(res.days).toMatchObject([{ status: 'done', booked: 1, deleted: 1, applied: 1, cleared: 1, refused: [] }])
      const fills = await repos.fillRepo.listForRun(s.runId)
      expect(fills.find((f) => f.id === gone)).toBeUndefined()
      expect(fills.find((f) => f.id === replaced)).toMatchObject({ side: 'sell', bucketIdx: 0, shares: 6, price: 1_030_000n, fee: 150, orderType: 'target', orderPrice: 1_030_000n, orderedShares: 6, orderTime: '09:31:02' })
      expect(fills.find((f) => f.id === same)).toEqual(sameFill)
      expect(fills.filter((f) => f.shares === 3)).toMatchObject([{ side: 'buy', price: 900_000n, source: 'capture' }])
      const after = await s.state()
      expect(after.pending.filter((p) => [sellRow, buyRow, sameRow].includes(p.id)).map((p) => p.status)).toEqual(['confirmed', 'confirmed', 'confirmed'])
      expect(after.decisions.map((d) => d.outcome)).toEqual(['confirmed', 'confirmed', 'confirmed'])
      expect((await db.select().from(visionReviews).where(eq(visionReviews.runId, s.runId))).length).toBe(3)
    })
  })
})
