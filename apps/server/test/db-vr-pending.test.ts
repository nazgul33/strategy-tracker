import { describe, test, expect, beforeAll } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { CHOICE_TTL_MS } from '../src/domain/capture-choice'
import { VrPendingChangedError, type NewVrFill, type NewVrPending, type NewVrRun } from '../src/domain/vr/repo-types'
import { NO_RECORD, noRecords } from './decision-fakes'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: VR pending fills and capture choices', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  async function selectRows<T>(q: SQL): Promise<T[]> {
    const [rows] = (await db.execute(q)) as unknown as [T[], unknown]
    return rows
  }

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const newVr = (over: Partial<NewVrRun> = {}): NewVrRun => {
    const u = uniq()
    return {
      ticker: 'V' + u.slice(-10), name: 'vrp-' + u, costPpm: 25,
      g: 10, formula: 'skill', bandPpm: 150_000, spendLimitPpm: 500_000, cycleDepositCents: 12_300,
      initialVCents: 1_000_000, openingCashCents: 250_000, openedOn: '2026-11-02', ...over,
    }
  }
  const newRun = () => repos.vrRunRepo.create(newVr())
  const newCapture = async (runId: number) => (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + uniq(), status: 'parsed' })).id!
  const row = (runId: number, captureId: number, over: Partial<NewVrPending> = {}): NewVrPending =>
    ({ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
  const fill = (runId: number, over: Partial<NewVrFill> = {}): NewVrFill =>
    ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', ...over })

  test('a mark round-trips with what it cites; an update replaces or clears all of it; a row with no mark reads null', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b] = await repos.vrPendingRepo.insertMany([
      row(run, cap, { dupPrice: 443_900n, dupKind: 'near-day', dupOn: '2026-11-02', dupShares: 3, dupOrderPrice: 443_900n }),
      row(run, cap, { dupPrice: 400_000n }),
    ])
    expect(await repos.vrPendingRepo.get(run, a!)).toMatchObject({ dupPrice: 443_900n, dupKind: 'near-day', dupOn: '2026-11-02', dupShares: 3, dupOrderPrice: 443_900n })
    expect(await repos.vrPendingRepo.get(run, b!)).toMatchObject({ dupPrice: 400_000n, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null })
    const patch = { side: 'buy' as const, shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03' }
    await repos.vrPendingRepo.update(run, a!, { ...patch, dupPrice: 451_500n, dupKind: 'impossible', dupOn: '2026-11-03', dupShares: 3, dupOrderPrice: 440_000n })
    expect(await repos.vrPendingRepo.get(run, a!)).toMatchObject({ dupPrice: 451_500n, dupKind: 'impossible', dupOn: '2026-11-03', dupOrderPrice: 440_000n })
    await repos.vrPendingRepo.update(run, a!, patch)
    expect(await repos.vrPendingRepo.get(run, a!)).toMatchObject({ dupKind: 'impossible' })
    await repos.vrPendingRepo.update(run, a!, { ...patch, dupPrice: null })
    expect(await repos.vrPendingRepo.get(run, a!)).toMatchObject({ dupPrice: null, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null })
  })

  test('pending rows round-trip and list by date then id', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    expect(await repos.vrPendingRepo.insertMany([])).toEqual([])
    const [late, early1, early2] = await repos.vrPendingRepo.insertMany([
      row(run, cap, { filledOn: '2026-11-09' }),
      row(run, cap, { fee: 7, dupPrice: 444_000n, orderPrice: 443_900n }),
      row(run, cap, { dateRead: false }),
    ]) as [number, number, number]
    expect(late).toBeLessThan(early1)
    expect(early1).toBeLessThan(early2)

    expect((await repos.vrPendingRepo.listForRun(run)).map((r) => r.id)).toEqual([early1, early2, late])
    const got = (await repos.vrPendingRepo.get(run, early1))!
    expect(got).toMatchObject({
      id: early1, runId: run, captureId: cap, side: 'buy', shares: 3, price: 451_500n, fee: 7,
      filledOn: '2026-11-03', dateRead: true, dupPrice: 444_000n, orderPrice: 443_900n, status: 'pending',
    })
    expect(typeof got.price).toBe('bigint')
    expect(typeof got.orderPrice).toBe('bigint')
    expect(typeof got.dupPrice).toBe('bigint')
    expect(Object.keys(got).sort()).toEqual(['captureId', 'createdAt', 'dateRead', 'dupKind', 'dupOn', 'dupOrderPrice', 'dupPrice', 'dupShares', 'fee', 'filledOn', 'id', 'orderPrice', 'orderTime', 'orderType', 'orderedShares', 'price', 'runId', 'shares', 'side', 'status'])
    expect(got.createdAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
    expect(await repos.vrPendingRepo.get(run, early2)).toMatchObject({ fee: null, dupPrice: null, dateRead: false, orderPrice: null })

    expect(await repos.vrPendingRepo.reject(run, late, NO_RECORD)).toBe(true)
    expect((await repos.vrPendingRepo.listForRun(run, 'pending')).map((r) => r.id)).toEqual([early1, early2])
    expect((await repos.vrPendingRepo.listForRun(run, 'rejected')).map((r) => r.id)).toEqual([late])
    expect(await repos.vrPendingRepo.listForRun(run)).toHaveLength(3)
    expect(await repos.vrPendingRepo.countPending(run)).toBe(2)

    expect(await repos.vrPendingRepo.listForRun(other)).toEqual([])
    expect(await repos.vrPendingRepo.get(other, early1)).toBeNull()
    expect(await repos.vrPendingRepo.countPending(other)).toBe(0)
  })

  test('update changes a pending row and refuses a decided one', async () => {
    const run = await newRun()
    const other = await newRun()
    const [id] = await repos.vrPendingRepo.insertMany([row(run, await newCapture(run), { dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n })]) as [number]
    const patch = { side: 'sell' as const, shares: 5, price: 462_500n, fee: 9, filledOn: '2026-11-04' }
    expect(await repos.vrPendingRepo.update(run, id, patch)).toBe(true)
    const after = (await repos.vrPendingRepo.get(run, id))!
    expect(after).toMatchObject({ ...patch, dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n, status: 'pending' })
    expect(await repos.vrPendingRepo.update(run, id, patch)).toBe(true)

    expect(await repos.vrPendingRepo.update(run, id, { ...patch, orderPrice: 443_900n, dateRead: true })).toBe(true)
    expect(await repos.vrPendingRepo.get(run, id)).toMatchObject({ orderPrice: 443_900n, dateRead: true, dupPrice: 400_000n })
    expect(await repos.vrPendingRepo.update(run, id, { ...patch, orderPrice: null })).toBe(true)
    expect(await repos.vrPendingRepo.get(run, id)).toMatchObject({ orderPrice: null, dateRead: true })
    expect(await repos.vrPendingRepo.update(run, id, { ...patch, dateRead: false, orderPrice: 400_000n })).toBe(true)

    expect(await repos.vrPendingRepo.update(other, id, { ...patch, shares: 99 })).toBe(false)
    expect(await repos.vrPendingRepo.get(run, id)).toEqual(after)

    expect(await repos.vrPendingRepo.reject(run, id, NO_RECORD)).toBe(true)
    const rejected = (await repos.vrPendingRepo.get(run, id))!
    expect(await repos.vrPendingRepo.update(run, id, { ...patch, shares: 99 })).toBe(false)
    expect(await repos.vrPendingRepo.get(run, id)).toEqual(rejected)
  })

  test('restore is a guarded update: only a rejected row of the run comes back, and keeps its mark', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [id, waiting, done] = await repos.vrPendingRepo.insertMany([row(run, cap, { dupPrice: 444_000n }), row(run, cap), row(run, cap)]) as [number, number, number]
    expect(await repos.vrPendingRepo.restore(run, id)).toBe(false)
    expect(await repos.vrPendingRepo.reject(run, id, NO_RECORD)).toBe(true)
    expect(await repos.vrPendingRepo.restore(other, id)).toBe(false)
    expect((await repos.vrPendingRepo.get(run, id))!.status).toBe('rejected')
    expect(await repos.vrPendingRepo.restore(run, id)).toBe(true)
    expect(await repos.vrPendingRepo.get(run, id)).toMatchObject({ status: 'pending', dupPrice: 444_000n })
    expect(await repos.vrPendingRepo.restore(run, id)).toBe(false)
    expect(await repos.vrPendingRepo.restore(run, waiting)).toBe(false)
    expect(await repos.vrPendingRepo.confirm(run, done, fill(run), NO_RECORD)).not.toBeNull()
    expect(await repos.vrPendingRepo.restore(run, done)).toBe(false)
    expect((await repos.vrPendingRepo.get(run, done))!.status).toBe('confirmed')
  })

  test('listRejected: rejected rows only, newest date first, from the cycle start when given, at most 50', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const ids = await repos.vrPendingRepo.insertMany([
      row(run, cap, { filledOn: '2026-11-01' }), row(run, cap, { filledOn: '2026-11-05' }), row(run, cap, { filledOn: '2026-11-05' }),
      row(run, cap, { filledOn: '2026-11-07' }), row(other, cap, { filledOn: '2026-11-08' }),
    ]) as [number, number, number, number, number]
    for (const id of ids.slice(0, 3)) await repos.vrPendingRepo.reject(run, id, NO_RECORD)
    await repos.vrPendingRepo.reject(other, ids[4], NO_RECORD)
    // taken in long before any cycle start below: only the trade date can put them in scope
    await db.execute(sql`UPDATE vr_pending_fills SET created_at = '2026-01-01 00:00:00' WHERE id IN (${ids[0]}, ${ids[1]}, ${ids[2]}, ${ids[3]}, ${ids[4]})`)
    expect((await repos.vrPendingRepo.listRejected(run, null)).map((r) => r.id)).toEqual([ids[2], ids[1], ids[0]])
    expect((await repos.vrPendingRepo.listRejected(run, '2026-11-05')).map((r) => r.id)).toEqual([ids[2], ids[1]])
    expect(await repos.vrPendingRepo.listRejected(run, '2026-11-08')).toEqual([])
    // a row dated before the start but taken in (and rejected) on or after the start's day is in scope too
    await db.execute(sql`UPDATE vr_pending_fills SET created_at = '2026-11-08 00:00:00' WHERE id = ${ids[0]}`)
    expect((await repos.vrPendingRepo.listRejected(run, '2026-11-08')).map((r) => r.id)).toEqual([ids[0]])
    expect((await repos.vrPendingRepo.listRejected(run, '2026-11-09')).map((r) => r.id)).toEqual([])
    const many = await repos.vrPendingRepo.insertMany(Array.from({ length: 52 }, () => row(other, cap, { filledOn: '2026-11-02' })))
    for (const id of many) await repos.vrPendingRepo.reject(other, id, NO_RECORD)
    expect((await repos.vrPendingRepo.listRejected(other, null)).length).toBe(50)
  })

  test('confirm marks the row and inserts the fill together', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [id, id2, id3] = await repos.vrPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]

    const fid = await repos.vrPendingRepo.confirm(run, id, fill(run, { orderPrice: 443_900n }), NO_RECORD)
    expect(typeof fid).toBe('number')
    expect(await repos.vrFillRepo.get(run, fid!)).toMatchObject({ source: 'capture', shares: 3, price: 451_500n, fee: 3, orderPrice: 443_900n })
    await repos.vrFillRepo.update(run, fid!, { side: 'buy', shares: 4, price: 451_500n, fee: 3, filledOn: '2026-11-03' })
    expect(await repos.vrFillRepo.get(run, fid!)).toMatchObject({ shares: 4, orderPrice: 443_900n })
    expect((await repos.vrPendingRepo.get(run, id))!.status).toBe('confirmed')

    const fillsBefore = await repos.vrFillRepo.listForRun(run)
    expect(fillsBefore).toHaveLength(1)
    expect(await repos.vrPendingRepo.confirm(run, id, fill(run), NO_RECORD)).toBeNull()
    expect(await repos.vrFillRepo.listForRun(run)).toHaveLength(1)

    expect(await repos.vrPendingRepo.confirm(other, id2, fill(other), NO_RECORD)).toBeNull()
    expect(await repos.vrFillRepo.listForRun(other)).toEqual([])
    expect((await repos.vrPendingRepo.get(run, id2))!.status).toBe('pending')

    await expect(repos.vrPendingRepo.confirm(run, id3, fill(run, { shares: 2 ** 31 }), NO_RECORD)).rejects.toThrow()
    expect((await repos.vrPendingRepo.get(run, id3))!.status).toBe('pending')
    expect(await repos.vrFillRepo.listForRun(run)).toEqual(fillsBefore)
    expect((await repos.vrFillRepo.get(run, await repos.vrFillRepo.insert({ ...fill(run), source: 'manual' })))!.orderPrice).toBeNull()
  })

  test('confirm refuses a fill for another run and writes nothing', async () => {
    const run = await newRun()
    const other = await newRun()
    const [id] = await repos.vrPendingRepo.insertMany([row(run, await newCapture(run))]) as [number]
    await expect(repos.vrPendingRepo.confirm(run, id, fill(other), NO_RECORD)).rejects.toThrow('fill.runId')
    expect((await repos.vrPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await repos.vrFillRepo.listForRun(run)).toEqual([])
    expect(await repos.vrFillRepo.listForRun(other)).toEqual([])
  })

  describe('confirmReplacing', () => {
    const setupReplace = async () => {
      const run = await newRun()
      const cap = await newCapture(run)
      const [a, b] = await repos.vrPendingRepo.insertMany([row(run, cap), row(run, cap)]) as [number, number]
      const typed = await repos.vrFillRepo.insert({ ...fill(run), shares: 24, source: 'manual' })
      const untouched = await repos.vrFillRepo.insert({ ...fill(run), filledOn: '2026-11-02', source: 'manual' })
      return { run, a, b, typed, untouched }
    }
    const state = async (run: number) => ({
      fills: await repos.vrFillRepo.listForRun(run),
      rows: (await repos.vrPendingRepo.listForRun(run)).map((r) => [r.id, r.status]),
    })

    test('marks the rows, deletes the fills and inserts the new ones together', async () => {
      const { run, a, b, typed, untouched } = await setupReplace()
      const ids = await repos.vrPendingRepo.confirmReplacing({ runId: run, rowIds: [a, b], deleteFillIds: [typed], fills: [fill(run, { shares: 12 }), fill(run, { shares: 12, orderPrice: 443_900n })], records: noRecords([a, b]) })
      const after = await state(run)
      expect(ids).toHaveLength(2)
      expect(after.fills.filter((f) => ids.includes(f.id)).map((f) => f.shares)).toEqual([12, 12])
      expect(after.rows).toEqual([[a, 'confirmed'], [b, 'confirmed']])
      expect(after.fills.map((f) => f.id)).toContain(untouched)
      expect(after.fills.map((f) => f.id)).not.toContain(typed)
      expect(after.fills.filter((f) => f.filledOn === '2026-11-03').map((f) => f.shares).sort()).toEqual([12, 12])
    })

    test('one row replacing one fill: the returned id is the inserted fill, the old fill is gone, and a refusal leaves both', async () => {
      const { run, a, typed, untouched } = await setupReplace()
      const before = await state(run)
      await expect(repos.vrPendingRepo.confirmReplacing({ runId: run, rowIds: [a], deleteFillIds: [typed], fills: [fill(run, { shares: 2 ** 31 })], records: noRecords([a]) })).rejects.toThrow()
      expect(await state(run)).toEqual(before)
      const [id] = await repos.vrPendingRepo.confirmReplacing({ runId: run, rowIds: [a], deleteFillIds: [typed], fills: [fill(run, { shares: 30 })], records: noRecords([a]) })
      const after = await state(run)
      expect(after.fills.map((f) => f.id).sort()).toEqual([untouched, id!].sort())
      expect(await repos.vrFillRepo.get(run, id!)).toMatchObject({ shares: 30 })
      expect(after.rows.find(([rid]) => rid === a)).toEqual([a, 'confirmed'])
    })

    test('confirmReplacing is one transaction: a failing insert leaves every fill and row as it was', async () => {
      const { run, a, b, typed } = await setupReplace()
      const before = await state(run)
      await expect(repos.vrPendingRepo.confirmReplacing({
        runId: run, rowIds: [a, b], deleteFillIds: [typed], fills: [fill(run, { shares: 12 }), fill(run, { shares: 2 ** 31 })],
        records: noRecords([a, b]),
      })).rejects.toThrow()
      expect(await state(run)).toEqual(before)
    })

    test('a row that is not pending, or a fill that is gone, throws VrPendingChangedError and writes nothing', async () => {
      const { run, a, b, typed } = await setupReplace()
      await repos.vrPendingRepo.reject(run, b, NO_RECORD)
      const before = await state(run)
      await expect(repos.vrPendingRepo.confirmReplacing({ runId: run, rowIds: [a, b], deleteFillIds: [typed], fills: [fill(run)], records: noRecords([a, b]) })).rejects.toBeInstanceOf(VrPendingChangedError)
      expect(await state(run)).toEqual(before)
      await expect(repos.vrPendingRepo.confirmReplacing({ runId: run, rowIds: [a], deleteFillIds: [typed, typed + 9_999], fills: [fill(run)], records: noRecords([a]) })).rejects.toBeInstanceOf(VrPendingChangedError)
      expect(await state(run)).toEqual(before)
      const other = await newRun()
      await expect(repos.vrPendingRepo.confirmReplacing({ runId: run, rowIds: [a], deleteFillIds: [], fills: [fill(other)], records: noRecords([a]) })).rejects.toThrow('another run')
      expect(await state(run)).toEqual(before)
    })

    test("another run's fill id is not deleted", async () => {
      const { run, a } = await setupReplace()
      const other = await newRun()
      const foreign = await repos.vrFillRepo.insert({ ...fill(other), source: 'manual' })
      await expect(repos.vrPendingRepo.confirmReplacing({ runId: run, rowIds: [a], deleteFillIds: [foreign], fills: [], records: noRecords([a]) })).rejects.toBeInstanceOf(VrPendingChangedError)
      expect(await repos.vrFillRepo.get(other, foreign)).not.toBeNull()
    })
  })

  test('hasAnyForCapture is true for a row in any status and false without one', async () => {
    const run = await newRun()
    const [none, pend, conf, rej] = [await newCapture(run), await newCapture(run), await newCapture(run), await newCapture(run)]
    const [, c, r] = await repos.vrPendingRepo.insertMany([row(run, pend), row(run, conf), row(run, rej)]) as [number, number, number]
    expect(await repos.vrPendingRepo.hasAnyForCapture(none)).toBe(false)
    expect(await repos.vrPendingRepo.hasAnyForCapture(pend)).toBe(true)
    await repos.vrPendingRepo.confirm(run, c, fill(run), NO_RECORD)
    await repos.vrPendingRepo.reject(run, r, NO_RECORD)
    expect(await repos.vrPendingRepo.hasAnyForCapture(conf)).toBe(true)
    expect(await repos.vrPendingRepo.hasAnyForCapture(rej)).toBe(true)
    expect(await repos.vrPendingRepo.hasAnyForCapture(pend)).toBe(true)
  })

  test('reject only moves a pending row; the capture checks follow', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b] = await repos.vrPendingRepo.insertMany([row(run, cap), row(run, cap)]) as [number, number]
    expect(await repos.vrPendingRepo.hasPendingForCapture(cap)).toBe(true)

    expect(await repos.vrPendingRepo.confirm(run, a, fill(run), NO_RECORD)).not.toBeNull()
    expect(await repos.vrPendingRepo.reject(run, b, NO_RECORD)).toBe(true)
    expect(await repos.vrPendingRepo.hasPendingForCapture(cap)).toBe(false)
    expect((await repos.vrPendingRepo.get(run, a))!.status).toBe('confirmed')

    expect(await repos.vrPendingRepo.reject(run, a, NO_RECORD)).toBe(false)
    expect((await repos.vrPendingRepo.get(run, a))!.status).toBe('confirmed')
    expect(await repos.vrPendingRepo.reject(run, b, NO_RECORD)).toBe(false)
  })

  /** Polls until a statement on `capture_choices` waits for a row lock (`innodb_trx` is server-wide, so it is filtered by the table), 5 s at most: the sweep is then blocked behind the open answer. */
  async function waitForLockWait(): Promise<void> {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const rows = await selectRows<{ n: number | string }>(sql`SELECT COUNT(*) AS n FROM information_schema.innodb_trx WHERE trx_state = 'LOCK WAIT' AND trx_query LIKE '%capture_choices%'`)
      if (Number(rows[0]!.n) > 0) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error('no transaction reached LOCK WAIT within 5 s')
  }

  describe('capture choices', () => {
    const chat = () => `chat-${uniq()}`
    const park = (chatId: string, base64 = 'QUJD', over: { messageId?: number | null; pinnedRunId?: number | null } = {}) => repos.captureChoiceRepo.park({
      chatId, messageId: over.messageId === undefined ? 42 : over.messageId, pinnedRunId: over.pinnedRunId ?? null,
      image: { base64, mime: 'image/jpeg' }, receivedOn: '2026-11-26',
    })
    const cutoff = () => new Date(Date.now() - CHOICE_TTL_MS)
    const age = (...ids: number[]) => db.execute(sql`UPDATE capture_choices SET created_at = created_at - INTERVAL 2 DAY WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`)

    test('park and get round-trip chat, message id, pinned run id, image and the day received; askedAt and answer start null', async () => {
      const base64 = randomBytes(1024 * 1024).toString('base64')
      const c = chat()
      const id = await park(c, base64, { pinnedRunId: 9 })
      const got = (await repos.captureChoiceRepo.get(id))!
      expect(got.image.base64 === base64).toBe(true)
      expect(got).toMatchObject({
        id, chatId: c, messageId: 42, pinnedRunId: 9, image: { mime: 'image/jpeg' }, receivedOn: '2026-11-26', askedAt: null, answer: null,
      })
      expect(got.createdAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
      const bare = (await repos.captureChoiceRepo.get(await park(c, 'QUJD', { messageId: null })))!
      expect(bare).toMatchObject({ messageId: null, pinnedRunId: null })
      expect(await repos.captureChoiceRepo.get(999_999_999)).toBeNull()
    })

    test('front is the chat\'s oldest unanswered unexpired row, without the image, and never another chat\'s', async () => {
      const [a, b] = [chat(), chat()]
      expect(await repos.captureChoiceRepo.front(a, cutoff())).toBeNull()
      const expired = await park(a)
      await age(expired)
      const first = await park(a, randomBytes(64).toString('base64'))
      const second = await park(a)
      await park(b)
      const front = (await repos.captureChoiceRepo.front(a, cutoff()))!
      expect(front).toEqual({ id: first, messageId: 42, pinnedRunId: null, askedAt: null })
      expect('image' in front).toBe(false)
      await repos.captureChoiceRepo.answer(first, 'mr', new Date('2000-01-01T00:00:00Z'))
      expect((await repos.captureChoiceRepo.front(a, cutoff()))!.id).toBe(second)
      await repos.captureChoiceRepo.answer(second, 'cancel', new Date('2000-01-01T00:00:00Z'))
      expect(await repos.captureChoiceRepo.front(a, cutoff())).toBeNull()
    })

    test('markAsked stamps askedAt', async () => {
      const c = chat()
      const id = await park(c)
      await repos.captureChoiceRepo.markAsked(id)
      const got = (await repos.captureChoiceRepo.get(id))!
      expect(got.askedAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
      expect((await repos.captureChoiceRepo.front(c, cutoff()))!.askedAt).toBe(got.askedAt)
    })

    test('answer keeps the image, finish empties it, cancel empties it at once, and two racing answers yield exactly one true', async () => {
      const id = await park(chat(), randomBytes(64 * 1024).toString('base64'))
      const before = (await repos.captureChoiceRepo.get(id))!
      expect(before.image.base64.length).toBeGreaterThan(0)
      const answeredAt = () => selectRows<{ answered_at: unknown }>(sql`SELECT answered_at FROM capture_choices WHERE id = ${id}`)
      expect((await answeredAt())[0]!.answered_at).toBeNull()
      expect(await repos.captureChoiceRepo.answer(id, 'vr', new Date('2000-01-01T00:00:00Z'))).toBe(true)
      const claimed = (await repos.captureChoiceRepo.get(id))!
      expect(claimed).toEqual({ ...before, answer: 'vr' })
      expect((await answeredAt())[0]!.answered_at).not.toBeNull()
      expect(await repos.captureChoiceRepo.answer(id, 'mr', new Date('2000-01-01T00:00:00Z'))).toBe(false)
      expect(await repos.captureChoiceRepo.get(id)).toEqual(claimed)
      await repos.captureChoiceRepo.finish(id)
      const after = (await repos.captureChoiceRepo.get(id))!
      expect(after).toEqual({ ...before, answer: 'vr', image: { base64: '', mime: 'image/jpeg' } })

      const cancelled = await park(chat(), randomBytes(1024).toString('base64'))
      expect(await repos.captureChoiceRepo.answer(cancelled, 'cancel', new Date('2000-01-01T00:00:00Z'))).toBe(true)
      expect((await repos.captureChoiceRepo.get(cancelled))!).toMatchObject({ answer: 'cancel', image: { base64: '' } })

      const racing = await park(chat())
      const results = await Promise.all([repos.captureChoiceRepo.answer(racing, 'mr', new Date('2000-01-01T00:00:00Z')), repos.captureChoiceRepo.answer(racing, 'cancel', new Date('2000-01-01T00:00:00Z'))])
      expect(results.filter(Boolean)).toHaveLength(1)
      expect((await repos.captureChoiceRepo.get(racing))!.answer).toBe(results[0] ? 'mr' : 'cancel')
    })

    test('listOpen lists unanswered and claimed-unfinished unexpired rows in every chat, with their pinned run', async () => {
      const base = (await repos.captureChoiceRepo.listOpen(cutoff())).length
      const open = await park(chat())
      await park(chat(), 'QUJD', { pinnedRunId: 41 })
      const listed = await repos.captureChoiceRepo.listOpen(cutoff())
      expect(listed.length).toBe(base + 2)
      expect(listed.filter((r) => r.pinnedRunId === 41)).toHaveLength(1)
      const claimedBefore = listed.filter((r) => r.claimed).length
      const answered = await park(chat())
      await repos.captureChoiceRepo.answer(answered, 'mr', new Date('2000-01-01T00:00:00Z'))
      const withClaimed = await repos.captureChoiceRepo.listOpen(cutoff())
      expect(withClaimed.length).toBe(base + 3) // claimed but unfinished: its image is still there
      expect(withClaimed.filter((r) => r.claimed)).toHaveLength(claimedBefore + 1)
      await repos.captureChoiceRepo.finish(answered)
      expect((await repos.captureChoiceRepo.listOpen(cutoff())).length).toBe(base + 2)
      const cancelled = await park(chat())
      await repos.captureChoiceRepo.answer(cancelled, 'cancel', new Date('2000-01-01T00:00:00Z'))
      expect((await repos.captureChoiceRepo.listOpen(cutoff())).length).toBe(base + 2)
      await age(open)
      expect((await repos.captureChoiceRepo.listOpen(cutoff())).length).toBe(base + 1)
    })

    test('requeueUnfinished resets claimed rows that still hold an image, per chat, and leaves finished, cancelled and open rows alone', async () => {
      const [a, b] = [chat(), chat()]
      const a1 = await park(a)
      const a2 = await park(a, 'QUJD', { pinnedRunId: 5 })
      const done = await park(a)
      const cancelled = await park(a)
      const open = await park(a)
      const b1 = await park(b)
      await repos.captureChoiceRepo.markAsked(a1)
      for (const id of [a1, a2, done, b1]) await repos.captureChoiceRepo.answer(id, 'mr', new Date('2000-01-01T00:00:00Z'))
      await repos.captureChoiceRepo.finish(done)
      await repos.captureChoiceRepo.answer(cancelled, 'cancel', new Date('2000-01-01T00:00:00Z'))
      // rows other tests left behind may be re-queued too; only this test's chats are compared
      const report = (await repos.captureChoiceRepo.requeueUnfinished()).filter((r) => r.chatId === a || r.chatId === b)
      expect([...report].sort((x, y) => x.chatId.localeCompare(y.chatId))).toEqual([{ chatId: a, count: 2 }, { chatId: b, count: 1 }].sort((x, y) => x.chatId.localeCompare(y.chatId)))
      const row = async (id: number) => (await repos.captureChoiceRepo.get(id))!
      expect(await row(a1)).toMatchObject({ answer: null, askedAt: null, image: { base64: 'QUJD' } })
      expect(await row(b1)).toMatchObject({ answer: null, askedAt: null, image: { base64: 'QUJD' } })
      const stamps = await selectRows<{ answered_at: unknown }>(sql`SELECT answered_at FROM capture_choices WHERE id = ${a1}`)
      expect(stamps[0]!.answered_at).toBeNull()
      expect(await row(a2)).toMatchObject({ answer: null, pinnedRunId: 5 })
      expect(await row(done)).toMatchObject({ answer: 'mr', image: { base64: '' } })
      expect(await row(cancelled)).toMatchObject({ answer: 'cancel', image: { base64: '' } })
      expect(await row(open)).toMatchObject({ answer: null })
      expect((await repos.captureChoiceRepo.requeueUnfinished()).filter((r) => r.chatId === a || r.chatId === b)).toEqual([])
    })

    test('answer claims only a row created at or after the cutoff: an old row a sweep has not deleted yet is not claimed', async () => {
      const c = chat()
      const old = await park(c)
      const fresh = await park(c)
      await age(old)
      expect(await repos.captureChoiceRepo.answer(old, 'mr', cutoff())).toBe(false)
      expect(await repos.captureChoiceRepo.get(old)).toMatchObject({ answer: null, image: { base64: 'QUJD' } })
      expect(await repos.captureChoiceRepo.answer(fresh, 'mr', cutoff())).toBe(true)
      expect(await repos.captureChoiceRepo.answer(old, 'mr', new Date(Date.now() - 10 * CHOICE_TTL_MS))).toBe(true)
    })

    test('requeueUnfinished leaves the rows its live callback names, and asks it only for locked claimed rows', async () => {
      const c = chat()
      const mine = await park(c)
      const stranded = await park(c)
      const open = await park(c)
      for (const id of [mine, stranded]) await repos.captureChoiceRepo.answer(id, 'mr', new Date('2000-01-01T00:00:00Z'))
      const asked: number[] = []
      const report = await repos.captureChoiceRepo.requeueUnfinished((id) => { asked.push(id); return id === mine })
      expect(report.filter((r) => r.chatId === c)).toEqual([{ chatId: c, count: 1 }])
      expect(asked).toContain(mine)
      expect(asked).not.toContain(open)
      expect(await repos.captureChoiceRepo.get(mine)).toMatchObject({ answer: 'mr' })
      expect(await repos.captureChoiceRepo.get(stranded)).toMatchObject({ answer: null, askedAt: null })
      expect(await repos.captureChoiceRepo.get(open)).toMatchObject({ answer: null })
      expect((await repos.captureChoiceRepo.requeueUnfinished((id) => id === mine)).filter((r) => r.chatId === c)).toEqual([])
    })

    test('requeueUnfinished with every candidate live (or none) changes nothing', async () => {
      const c = chat()
      const mine = await park(c)
      await repos.captureChoiceRepo.answer(mine, 'mr', new Date('2000-01-01T00:00:00Z'))
      expect(await repos.captureChoiceRepo.requeueUnfinished(() => true)).toEqual([])
      expect(await repos.captureChoiceRepo.get(mine)).toMatchObject({ answer: 'mr' })
      await repos.captureChoiceRepo.finish(mine)
      expect((await repos.captureChoiceRepo.requeueUnfinished(() => true)).filter((r) => r.chatId === c)).toEqual([])
      expect((await repos.captureChoiceRepo.requeueUnfinished()).filter((r) => r.chatId === c)).toEqual([])
    })

    test('deleteOlderThan reports unanswered rows per chat and leaves chats with none out', async () => {
      const [a, b] = [chat(), chat()]
      const oldA1 = await park(a)
      const oldA2 = await park(a)
      const oldAnsweredA = await park(a)
      const oldAnsweredB = await park(b)
      await repos.captureChoiceRepo.answer(oldAnsweredA, 'mr', new Date('2000-01-01T00:00:00Z'))
      await repos.captureChoiceRepo.answer(oldAnsweredB, 'cancel', new Date('2000-01-01T00:00:00Z'))
      await age(oldA1, oldA2, oldAnsweredA, oldAnsweredB)
      const fresh = await park(b)
      // rows other tests left behind may be swept too; only this test's chats are compared
      const report = await repos.captureChoiceRepo.deleteOlderThan(cutoff())
      expect(report.filter((r) => r.chatId === a || r.chatId === b)).toEqual([{ chatId: a, unanswered: 2 }])
      for (const id of [oldA1, oldA2, oldAnsweredA, oldAnsweredB]) expect(await repos.captureChoiceRepo.get(id)).toBeNull()
      expect(await repos.captureChoiceRepo.get(fresh)).not.toBeNull()
    })

    test('deleteOlderThan counts what it deletes: a row answered while the sweep waits is not reported', async () => {
      const [a, b] = [chat(), chat()]
      const answeredMeanwhile = await park(a)
      const stillOpen = await park(b)
      await age(answeredMeanwhile, stillOpen)
      let release!: () => void
      const held = new Promise<void>((resolve) => { release = resolve })
      let locked!: () => void
      const hasLock = new Promise<void>((resolve) => { locked = resolve })
      // the answer is written inside a transaction that stays open while the sweep runs
      const answering = db.transaction(async (tx) => {
        await tx.execute(sql`UPDATE capture_choices SET answer = 'mr', image_base64 = '' WHERE id = ${answeredMeanwhile}`)
        locked()
        await held
      })
      await hasLock
      const sweeping = repos.captureChoiceRepo.deleteOlderThan(cutoff())
      await waitForLockWait()
      release()
      await answering
      const report = (await sweeping).filter((r) => r.chatId === a || r.chatId === b)
      expect(report).toEqual([{ chatId: b, unanswered: 1 }])
      expect(await repos.captureChoiceRepo.get(answeredMeanwhile)).toBeNull()
      expect(await repos.captureChoiceRepo.get(stillOpen)).toBeNull()
    })
  })
})
