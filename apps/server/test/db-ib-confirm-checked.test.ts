import { describe, test, expect, beforeAll, afterEach } from 'bun:test'
import { sql } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { IbClosing, NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { decisionFor } from './ib-review-fixture'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: the IB press day write', () => {
  let repos: ReturnType<typeof getRepos>
  let db: Awaited<ReturnType<typeof getDb>>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const made: number[] = []
  afterEach(async () => {
    for (const captureId of made.splice(0)) await repos.captureImageRepo.deleteFor(captureId)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const newRun = () => {
    const u = uniq()
    return repos.ibRunRepo.create({
      ticker: 'W' + u.slice(-10), name: 'ib-day-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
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
  const decisionsOf = async (captureId: number) => {
    const [rows] = await db.execute(sql`select outcome from vision_reviews where capture_id = ${captureId} order by id`) as unknown as [{ outcome: string }[], unknown]
    return rows.map((r) => r.outcome)
  }

  /** Three waiting rows of one screenshot (a: to clear, b and c: to book) and two booked fills (doomed: to delete, kept: left alone). */
  async function setup() {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b, c] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap, { shares: 4 }), row(run, cap, { side: 'sell', shares: 1 })]) as [number, number, number]
    const doomed = await repos.ibFillRepo.insert(fill(run, { shares: 9, source: 'manual' }))
    const kept = await repos.ibFillRepo.insert(fill(run, { shares: 8, source: 'manual' }))
    const record = (id: number, keep = false) => ({ decision: decisionFor(run, id, cap), keepCaptureId: keep ? cap : null })
    const w = (over: Partial<Parameters<typeof repos.ibPendingRepo.writeDay>[1]> = {}) => ({
      deleteIds: [doomed],
      confirm: [{ id: b, fill: fill(run, { shares: 4 }), record: record(b, true) }, { id: c, fill: fill(run, { side: 'sell', shares: 1 }), record: record(c) }],
      clear: [{ id: a, record: record(a) }],
      ...over,
    })
    const state = async () => ({
      rows: (await repos.ibPendingRepo.listForRun(run)).map((r) => [r.id, r.status]),
      fills: await repos.ibFillRepo.listForRun(run),
      decisions: await decisionsOf(cap),
      kept: await repos.captureImageRepo.isKept(cap),
    })
    return { run, cap, a, b, c, doomed, kept, w, state }
  }

  test('writeDay deletes, inserts in the order given, flips ticked and same rows with decisions and writes an accepted closing', async () => {
    const s = await setup()
    const cycle = (await repos.ibCycleRepo.latest(s.run))!
    const closing: IbClosing = { cycleId: cycle.id, days: ['2026-11-02'], fills: [fill(s.run, { source: 'assumed', filledOn: '2026-11-02', shares: 2 })] }
    const ids = await repos.ibPendingRepo.writeDay(s.run, s.w(), closing)
    expect(ids).toHaveLength(2)
    expect(ids![0]!).toBeLessThan(ids![1]!)
    const after = await s.state()
    expect(after.rows).toEqual([[s.a, 'confirmed'], [s.b, 'confirmed'], [s.c, 'confirmed']])
    const fills = after.fills.filter((f) => f.source === 'capture')
    expect(fills.map((f) => [f.id, f.side, f.shares])).toEqual([[ids![0]!, 'buy', 4], [ids![1]!, 'sell', 1]])
    expect(after.fills.some((f) => f.id === s.doomed)).toBe(false)
    expect(after.fills.find((f) => f.id === s.kept)).toMatchObject({ shares: 8, source: 'manual' })
    expect(after.decisions).toEqual(['confirmed', 'confirmed', 'confirmed'])
    expect(after.kept).toBe(true)
    expect(await repos.ibSettleRepo.latestForCycle(s.run, cycle.id)).toMatchObject({ how: 'close', endedCycle: true })
    expect((await repos.ibSettledDayRepo.listForRun(s.run)).map((d) => [d.tradeDate, d.how])).toEqual([['2026-11-02', 'assumed']])
    expect(after.fills.find((f) => f.source === 'assumed')).toMatchObject({ shares: 2 })
  })

  test('writeDay with no booking deletes and clears alone', async () => {
    const s = await setup()
    expect(await repos.ibPendingRepo.writeDay(s.run, { deleteIds: [s.doomed], confirm: [], clear: s.w().clear })).toEqual([])
    const after = await s.state()
    expect(after.rows).toEqual([[s.a, 'confirmed'], [s.b, 'pending'], [s.c, 'pending']])
    expect(after.fills.map((f) => f.id)).toEqual([s.kept])
  })

  test('writeDay rolls back on a row no longer waiting', async () => {
    const s = await setup()
    await repos.ibPendingRepo.reject(s.run, s.a, { record: { decision: null, keepCaptureId: null } })
    const before = await s.state()
    expect(await repos.ibPendingRepo.writeDay(s.run, s.w())).toBeNull()
    expect(await s.state()).toEqual(before)
  })

  test('writeDay rolls back on a fill gone, and on an insert that fails after the flips and deletes', async () => {
    const s = await setup()
    const before = await s.state()
    expect(await repos.ibPendingRepo.writeDay(s.run, s.w({ deleteIds: [s.doomed, s.doomed + 99_999] }))).toBeNull()
    expect(await s.state()).toEqual(before)
    const w = s.w()
    const huge = { ...w.confirm[1]!, fill: { ...w.confirm[1]!.fill, shares: 2 ** 31 } }
    const failure = await repos.ibPendingRepo.writeDay(s.run, { ...w, confirm: [w.confirm[0]!, huge] }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(Error)
    expect(await s.state()).toEqual(before)
  })

  test('writeDay refuses a fill or a decision of another run before it writes anything', async () => {
    const s = await setup()
    const before = await s.state()
    const w = s.w()
    await expect(repos.ibPendingRepo.writeDay(s.run, { ...w, confirm: [{ ...w.confirm[0]!, fill: fill(s.run + 1) }] })).rejects.toThrow('differs from runId')
    await expect(repos.ibPendingRepo.writeDay(s.run, { ...w, clear: [{ id: s.a, record: { decision: decisionFor(s.run + 1, s.a, s.cap), keepCaptureId: null } }] })).rejects.toThrow('given for run')
    expect(await s.state()).toEqual(before)
  })
})
