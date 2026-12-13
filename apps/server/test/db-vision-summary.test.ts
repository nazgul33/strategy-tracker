import { describe, test, expect, beforeAll } from 'bun:test'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { summarize } from '../src/domain/vision-summary'
import type { FinalValues, NewCaptureRead, NewVisionCall } from '../src/domain/vision-records-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// The summary's SQL against real rows. Every call is moved into the year 2031 and read through a window of its own, so rows other tests wrote do not count.
describeIf('db integration: the accuracy summary', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  // A window per test, so one test's rows never reach another's summary: 2031-01 .. 2031-12, one month each.
  let month = 0
  const window = () => {
    const m = String(++month).padStart(2, '0')
    return { at: `2031-${m}-10 12:00:00`, from: new Date(`2031-${m}-01T00:00:00Z`), to: new Date(`2031-${m}-28T00:00:00Z`) }
  }
  const mk = async (at: string, o: Partial<NewVisionCall> = {}) => {
    const id = await repos.visionCallRepo.insert({
      source: 'telegram', purpose: 'read', strategy: 'mr', runId: 1, model: 'm-1', promptVersion: 'aaaaaaaaaaaa', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: `sum${Date.now()}${seq++}`, ...o,
    })
    await db.execute(sql`UPDATE vision_calls SET called_at = ${at} WHERE id = ${id}`)
    return id
  }
  const read = async (visionCallId: number, o: Partial<NewCaptureRead> = {}) => (await repos.captureReadRepo.insertMany([{
    visionCallId, captureId: null, position: 0, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: 5, filledOn: '2031-01-05', orderType: null, orderPrice: null, orderPriceRead: false,
    orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null, ...o,
  }]))[0]!
  const AS_READ: FinalValues = { side: 'buy', shares: 3, price: 100000n, filledOn: '2031-01-05', fee: 5, orderPrice: null }
  const decide = (readId: number, outcome: 'confirmed' | 'rejected', final: Partial<FinalValues> = {}, feeOverridden = false) =>
    db.transaction((tx) => repos.visionDecisionRepo.insert(tx, { readId, captureId: null, runId: 1, outcome, final: outcome === 'rejected' ? null : { ...AS_READ, ...final }, feeOverridden }))

  test('counts calls by outcome, reads by disposition and the latest decision of each read, per strategy and period', async () => {
    const w = window()
    await mk(w.at, { outcome: 'http', fills: 0 })
    await mk(w.at, { outcome: 'empty', fills: 0, invalid: 2 })
    await mk(w.at, { outcome: 'not-configured', model: 'none', fills: 0 })
    await mk(w.at, { strategy: 'ib', outcome: 'timeout', fills: 0 })
    await mk('2031-12-30 00:00:00', { outcome: 'unparseable', fills: 0 })
    const ok = await mk(w.at, { fills: 5, invalid: 1 })
    const asRead = await read(ok)
    const edited = await read(ok, { position: 1, filledOn: null, fee: null })
    const flipped = await read(ok, { position: 2 })
    await read(ok, { position: 3, disposition: 'duplicate' })
    await read(ok, { position: 4, disposition: 'copy' })
    await read(ok, { position: 5, disposition: 'set-aside' })
    const conflict = await read(ok, { position: 6, disposition: 'conflict', correctionId: 1 })
    await decide(asRead, 'confirmed')
    await decide(edited, 'confirmed', { filledOn: '2031-01-06', price: 1n, fee: 9 }, true)
    await decide(flipped, 'rejected')
    await decide(flipped, 'confirmed', { shares: 8 })
    await decide(conflict, 'rejected')
    // legacy: a moved VR call and a legacy read are left out
    const old = await mk(w.at, { strategy: 'mr', model: 'legacy', promptVersion: 'legacy', fills: 9 })
    await decide(await read(old, { legacy: true }), 'confirmed')
    await decide(await read(ok, { position: 7, legacy: true }), 'confirmed')
    // a mask call of the window, whatever its strategy
    await mk(w.at, { purpose: 'mask', strategy: null, fills: 0 })
    await mk(w.at, { purpose: 'mask', strategy: null, fills: 0, outcome: 'timeout' })
    await mk(w.at, { purpose: 'mask', strategy: null, fills: 0, outcome: 'not-configured', model: 'none' })
    // an open correction and a waiting row
    await read(ok, { position: 8, disposition: 'conflict', correctionId: 9 })

    const s = await summarize('mr', w.from, w.to, repos)
    expect(s.calls).toBe(3)
    expect(s.failed).toEqual({ empty: 1, unparseable: 0, incompatible: 0, http: 1, timeout: 0 })
    expect(s.notConfigured).toBe(1)
    expect(s.fills).toBe(5)
    expect(s.invalid).toBe(3)
    expect(s.rows).toBe(3)
    expect(s.reads).toBe(8)
    expect(s.open).toBe(1)
    expect(s.bookedAsRead).toBe(1)
    expect(s.bookedEdited).toBe(2)
    expect(s.editedBy).toEqual({ side: 0, shares: 1, price: 1, date: 0, fee: 1, orderPrice: 0 })
    expect(s.rejected).toBe(0)
    expect(s.conflicts).toEqual({ applied: 0, dismissed: 1 })
    expect(s.duplicates).toBe(2)
    expect(s.setAside).toBe(1)
    expect(s.dateNotRead).toBe(1)
    expect(s.feeNotRead).toBe(1)
    expect(s.mask).toEqual({ calls: 2, failed: 1 })
    expect(s.byVersion).toEqual([])
    // no bounds: the call outside the window comes in too
    expect((await summarize('mr', null, null, repos)).calls).toBeGreaterThanOrEqual(4)
    expect((await summarize('ib', w.from, w.to, repos)).failed.timeout).toBe(1)
  })

  test('byVersion adds up to the total when two models appear', async () => {
    const w = window()
    const a = await mk(w.at, { strategy: 'vr', fills: 1 })
    const b = await mk(w.at, { strategy: 'vr', model: 'm-2', promptVersion: 'bbbbbbbbbbbb', fills: 1 })
    await decide(await read(a), 'confirmed')
    await decide(await read(b), 'confirmed', { shares: 1 })
    const s = await summarize('vr', w.from, w.to, repos)
    expect(s.byVersion.map((v) => [v.model, v.calls, v.bookedAsRead, v.bookedEdited]).sort()).toEqual([['m-1', 1, 1, 0], ['m-2', 1, 0, 1]])
    expect(s.bookedAsRead).toBe(1)
    expect(s.bookedEdited).toBe(1)
  })
})
