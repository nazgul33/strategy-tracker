import { describe, test, expect, beforeAll } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { RawFill } from '@st/ingest'
import { eq } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { captureImages, visionReviews } from '../src/db/schema'
import { captureReads, visionCalls } from '../src/db/schema-vision'
import { getRepos } from '../src/db/repos'
import type { IntakeCall } from '../src/domain/capture-reads'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { bringBackSetAside, confirmVrPending, editVrPending, listSetAside, listVrPending, rejectVrPending, restoreVrPending } from '../src/domain/vr/pending'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { pressTools } from './vr-confirm-checked-fixture'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const TODAY = '2026-11-10'

describeIf('db integration: VR reads, decisions and set-aside fills', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const png = (tag: string) => ({ base64: Buffer.from(`${tag}-${uniq()}`).toString('base64'), mime: 'image/png' })
  const fill = (ticker: string, over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker, shares: 3, price: '44.39', date: '2026-11-09', ...over })

  async function setup() {
    const u = uniq()
    const ticker = 'V' + u.slice(-10)
    const runId = await repos.vrRunRepo.create({ ticker, name: 'vrr-' + u, costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
    await repos.vrCycleRepo.open({
      runId, seq: 1, scheduledStart: '2026-11-03', startDate: '2026-11-03', vCents: 935_000, bandMinCents: 794_750, bandMaxCents: 1_075_250, openShares: 176, openPoolCents: 100_000,
      buyBudgetCents: 50_000, buyLot: 3, sellLot: 2, prevClose: null, evalCents: null, poolBeforeCents: null, ...DEFAULT_VR_SETTINGS, depositCents: 0, vKept: false, openFillId: 0,
    }, null)
    const run = (await repos.vrRunRepo.get(runId))!
    const deps = { repos, today: TODAY }
    const take = async (fills: RawFill[], image = png('vr')) => {
      const callId = await repos.visionCallRepo.insert({ source: 'telegram', purpose: 'read', strategy: 'vr', runId, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: fills.length, ms: 5, imageHash: 'h' + uniq() })
      const call: IntakeCall = { id: callId, positionOf: (f) => fills.indexOf(f) }
      return ingestVrCapture(run, image, fills, { ...deps, call })
    }
    const waiting = () => repos.vrPendingRepo.listForRun(runId, 'pending')
    const imageOf = async (captureId: number) => (await db.select().from(captureImages).where(eq(captureImages.captureId, captureId)))[0]
    const decisionsOf = async (readId: number) => (await db.select().from(visionReviews).where(eq(visionReviews.readId, readId))).sort((a, b) => a.id - b.id)
    const book = (shares: number, price: bigint, filledOn: string) => repos.vrFillRepo.insert({ runId, side: 'buy', shares, price, fee: 0, filledOn, source: 'manual' })
    const readsOfRun = () => db.select().from(captureReads).where(eq(captureReads.ticker, ticker)).orderBy(captureReads.id)
    return { ticker, runId, run, deps, take, waiting, imageOf, decisionsOf, book, readsOfRun, pressAll: pressTools({ run, runId, repos, deps }).pressAll }
  }

  test('an intake writes its reads in the rows\' transaction and a guess drop is a listed set-aside read of its capture\'s run', async () => {
    const s = await setup()
    await s.book(3, 443_900n, '2026-11-09')
    const out = await s.take([fill(s.ticker, { fee: '0.32' }), fill(s.ticker, { shares: 5, price: '44.00' })])
    expect(out).toMatchObject({ waiting: 1, dropped: 1, setAside: 1 })
    const [row] = await s.waiting()
    const reads = await repos.captureReadRepo.listForCaptures([row!.captureId])
    expect(reads.map((r) => [r.position, r.disposition, r.pendingStrategy, r.pendingId])).toEqual([[0, 'set-aside', null, null], [1, 'row', 'vr', row!.id]])
    expect(reads[0]).toMatchObject({ setAsideUntil: '2026-11-16', cites: { kind: 'booked', shares: 3, price: 443_900n, day: '2026-11-09', orderPrice: null } })
    expect((await repos.captureReadRepo.listSetAside(s.runId, TODAY)).map((r) => r.id)).toEqual([reads[0]!.id])
    expect(await repos.captureReadRepo.listSetAside(s.runId, '2026-11-17')).toEqual([])
    expect((await listSetAside(s.run, s.deps)).map((r) => [r.readId, r.hasImage, r.matched?.kind])).toEqual([[reads[0]!.id, true, 'booked']])
  })

  test('an all-dropped screenshot with a set-aside read stores its image, one with none does not', async () => {
    const s = await setup()
    await s.book(3, 443_900n, '2026-11-09')
    await s.take([fill(s.ticker)])
    const [aside] = await repos.captureReadRepo.listSetAside(s.runId, TODAY)
    expect((await s.imageOf(aside!.captureId!))).toBeDefined()
    const s2 = await setup()
    await repos.vrFillRepo.insert({ runId: s2.runId, side: 'buy', shares: 3, price: 443_900n, fee: 0, filledOn: '2026-11-09', source: 'capture', orderPrice: 443_900n, orderType: 'LOC', orderedShares: 3, orderTime: '09:31:05' })
    const out = await s2.take([fill(s2.ticker, { orderPrice: '44.39', orderType: 'LOC', orderedShares: 3, orderTime: '09:31:05' })])
    expect(out).toMatchObject({ waiting: 0, dropped: 1 })
    const [dup] = await s2.readsOfRun()
    expect(dup).toMatchObject({ disposition: 'duplicate', pendingId: null })
    expect(await s2.imageOf(dup!.captureId!)).toBeUndefined()
  })

  test('a confirm with keepImage writes its decision and raises keep in one transaction; a refused write leaves the row waiting', async () => {
    const s = await setup()
    await s.take([fill(s.ticker, { fee: '0.32' }), fill(s.ticker, { shares: 5, price: '44.00', fee: '0.30' })])
    const [a, b] = await s.waiting()
    await editVrPending(s.run, a!.id, { side: 'buy', shares: 4, price: '44.39', fee: '0.32', filledOn: '2026-11-09' }, s.deps)
    await confirmVrPending(s.run, a!.id, s.deps, undefined, true)
    const [readA] = [...(await repos.captureReadRepo.forPending('vr', [a!.id])).values()]
    expect(await s.decisionsOf(readA!.id)).toMatchObject([{ outcome: 'confirmed', finalShares: 4, finalPrice: 443_900n, finalFee: 32, feeOverridden: false, runId: s.runId }])
    expect((await s.imageOf(a!.captureId))!.keep).toBe(true)
    expect((await listVrPending(s.run, s.deps)).map((r) => [r.id, r.imageKept, r.edited])).toEqual([[b!.id, true, false]])
    // a decision of another run is refused before anything is written
    await expect(repos.vrPendingRepo.reject(s.runId, b!.id, { decision: { readId: 1, captureId: b!.captureId, runId: s.runId + 999, outcome: 'rejected', final: null, feeOverridden: false }, keepCaptureId: null })).rejects.toThrow('decision of run')
    expect((await repos.vrPendingRepo.get(s.runId, b!.id))!.status).toBe('pending')
  })

  test('a reject with keepImage raises keep; without it the image goes with the last row and the decision stays', async () => {
    const s = await setup()
    await s.take([fill(s.ticker)])
    const [row] = await s.waiting()
    await rejectVrPending(s.run, row!.id, s.deps, true)
    const read = (await repos.captureReadRepo.forPending('vr', [row!.id])).get(row!.id)!
    expect(await s.decisionsOf(read.id)).toMatchObject([{ outcome: 'rejected', finalShares: null }])
    expect((await s.imageOf(row!.captureId))!.keep).toBe(true)
    const s2 = await setup()
    await s2.take([fill(s2.ticker)])
    const [row2] = await s2.waiting()
    await rejectVrPending(s2.run, row2!.id, s2.deps)
    expect(await s2.imageOf(row2!.captureId)).toBeUndefined()
    expect(await s2.decisionsOf((await repos.captureReadRepo.forPending('vr', [row2!.id])).get(row2!.id)!.id)).toHaveLength(1)
  })

  test('the press writes every row\'s decision and keeps nothing it was not told to; a row decided again after a restore has two decisions', async () => {
    const s = await setup()
    await s.take([fill(s.ticker, { fee: '0.32' }), fill(s.ticker, { shares: 5, price: '44.00', fee: '0.30' })])
    const [a, b] = await s.waiting()
    await rejectVrPending(s.run, a!.id, s.deps, true)
    await restoreVrPending(s.run, a!.id, s.deps)
    expect((await s.pressAll()).days).toMatchObject([{ status: 'done', booked: 2, deleted: 0 }])
    const reads = await repos.captureReadRepo.forPending('vr', [a!.id, b!.id])
    expect((await s.decisionsOf(reads.get(a!.id)!.id)).map((d) => d.outcome)).toEqual(['rejected', 'confirmed'])
    expect((await s.decisionsOf(reads.get(b!.id)!.id)).map((d) => d.outcome)).toEqual(['confirmed'])
    expect((await repos.visionDecisionRepo.latestForReads([reads.get(a!.id)!.id])).get(reads.get(a!.id)!.id)).toMatchObject({ outcome: 'confirmed' })
    expect((await s.imageOf(a!.captureId))!.keep).toBe(true)
  })

  test('a row that updates a booked fill records its decision in the replace transaction', async () => {
    const s = await setup()
    const ID = { orderType: 'LOC', orderedShares: 3, orderTime: '09:31:05' }
    await repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 2, price: 443_000n, fee: 0, filledOn: '2026-11-09', source: 'capture', orderPrice: 443_900n, ...ID })
    await s.take([fill(s.ticker, { orderPrice: '44.39', ...ID })])
    const [row] = await s.waiting()
    await confirmVrPending(s.run, row!.id, s.deps, undefined, true)
    const read = (await repos.captureReadRepo.forPending('vr', [row!.id])).get(row!.id)!
    expect(await s.decisionsOf(read.id)).toMatchObject([{ outcome: 'confirmed', finalShares: 3 }])
    expect((await s.imageOf(row!.captureId))!.keep).toBe(true)
  })

  test('bring back makes a marked waiting row, links the read and keeps the shown record; a second bring back is refused', async () => {
    const s = await setup()
    const fillId = await s.book(3, 443_900n, '2026-11-09')
    await s.take([fill(s.ticker, { fee: '0.32' })])
    const [aside] = await repos.captureReadRepo.listSetAside(s.runId, TODAY)
    const { pendingId } = await bringBackSetAside(s.run, aside!.id, s.deps)
    expect(await repos.vrPendingRepo.get(s.runId, pendingId)).toMatchObject({ status: 'pending', shares: 3, price: 443_900n, fee: 32, dupPrice: 443_900n, dupKind: 'booked', dupOn: '2026-11-09', dupShares: 3 })
    expect(await repos.captureReadRepo.get(aside!.id)).toMatchObject({ disposition: 'row', pendingStrategy: 'vr', pendingId })
    expect(await repos.captureReadRepo.listSetAside(s.runId, TODAY)).toEqual([])
    expect(await repos.vrCaptureShownRepo.listForRun(s.runId)).toMatchObject([{ captureId: aside!.captureId, fillId, pendingId: null, updates: false }])
    await expect(bringBackSetAside(s.run, aside!.id, s.deps)).rejects.toMatchObject({ kind: 'vr-not-set-aside' })
    expect(await s.waiting()).toHaveLength(1)
    await confirmVrPending(s.run, pendingId, s.deps, { marked: true })
    expect(await s.decisionsOf(aside!.id)).toMatchObject([{ outcome: 'confirmed' }])
  })

  test('a bring back whose row cannot be written leaves the read set aside, and an intake whose reads cannot be written leaves no row', async () => {
    const s = await setup()
    await s.book(3, 443_900n, '2026-11-09')
    await s.take([fill(s.ticker)])
    const [aside] = await repos.captureReadRepo.listSetAside(s.runId, TODAY)
    const taken: NewVrPending = { runId: s.runId, captureId: aside!.captureId!, side: 'buy', shares: 1, price: 1n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null }
    await expect(repos.vrPendingRepo.bringBack({ ...taken, shares: 2 ** 31 }, aside!.id)).rejects.toThrow()
    expect(await s.waiting()).toEqual([])
    expect(await repos.captureReadRepo.get(aside!.id)).toMatchObject({ disposition: 'set-aside', pendingId: null })
    // one row, no read for it: refused after the row went in
    await expect(repos.vrPendingRepo.insertCapture([taken], [], { ofRows: [], others: [] })).rejects.toThrow()
    // the same (strategy, pending id) pair twice: the second read refuses and the row goes with it
    const read = { visionCallId: aside!.visionCallId, captureId: aside!.captureId, position: 0, side: 'buy' as const, ticker: s.ticker, shares: 3, price: 1n, fee: null, filledOn: null, orderType: null, orderPrice: null, orderPriceRead: false, orderedShares: null, orderTime: null, disposition: 'duplicate' as const, correctionId: null, cites: null, setAsideUntil: null }
    const pair = { ...read, pendingStrategy: 'vr' as const, pendingId: 987_654 }
    await expect(repos.vrPendingRepo.insertCapture([taken], [], { ofRows: [{ ...read, disposition: 'row' }], others: [pair, pair] })).rejects.toThrow()
    expect(await s.waiting()).toEqual([])
  })

  test('a replace whose records do not match its rows is refused before anything is written', async () => {
    const s = await setup()
    await s.take([fill(s.ticker), fill(s.ticker, { shares: 5, price: '44.00' })])
    const [a, b] = await s.waiting()
    const f = { runId: s.runId, side: 'buy' as const, shares: 3, price: 443_900n, fee: 0, filledOn: '2026-11-09', source: 'capture' as const }
    const none = { decision: null, keepCaptureId: null }
    await expect(repos.vrPendingRepo.confirmReplacing({ runId: s.runId, rowIds: [a!.id, b!.id], deleteFillIds: [], fills: [f, f], records: [none] })).rejects.toThrow('records')
    await expect(repos.vrPendingRepo.confirmReplacing({ runId: s.runId, rowIds: [a!.id], deleteFillIds: [], fills: [f], records: undefined as never })).rejects.toThrow('records')
    expect((await s.waiting()).map((r) => r.id)).toEqual([a!.id, b!.id])
  })

  test('an undated read is brought back on the New York day of its call', async () => {
    const s = await setup()
    await s.book(3, 443_900n, TODAY)
    await s.take([fill(s.ticker, { date: undefined })])
    const [aside] = await repos.captureReadRepo.listSetAside(s.runId, TODAY)
    expect((await repos.visionCallRepo.get(aside!.visionCallId))).toMatchObject({ id: aside!.visionCallId, strategy: 'vr', runId: s.runId, outcome: 'ok' })
    expect(await repos.visionCallRepo.get(2_000_000_000)).toBeNull()
    // 02:30 UTC on 11-07 is 21:30 on 11-06 in New York
    await db.update(visionCalls).set({ calledAt: '2026-11-07 02:30:00' }).where(eq(visionCalls.id, aside!.visionCallId))
    const { pendingId } = await bringBackSetAside(s.run, aside!.id, s.deps)
    expect(await repos.vrPendingRepo.get(s.runId, pendingId)).toMatchObject({ filledOn: '2026-11-06', dateRead: false })
  })
})
