import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { decide, decideReject, manyOf } from './ib-review-fixture'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: IB pending fills', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const uniq = () => `${Date.now()}${seq++}`
  const newRun = () => {
    const u = uniq()
    return repos.ibRunRepo.create({
      ticker: 'P' + u.slice(-10), name: 'ib-pending-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
  const newCapture = async (runId: number) => (await repos.captureRepo.insert({ runId, chatId: 'c', imageHash: 'h' + uniq(), status: 'parsed' })).id!
  const row = (runId: number, captureId: number, over: Partial<NewIbPending> = {}): NewIbPending =>
    ({ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
  const fill = (runId: number, over: Partial<NewIbFill> = {}): NewIbFill =>
    ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', orderKind: null, orderPrice: null, ...over })

  test('insertMany stores the rows and answers their ids in order', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    expect(await repos.ibPendingRepo.insertMany([])).toEqual([])
    const [a, b, c] = await repos.ibPendingRepo.insertMany([
      row(run, cap, { filledOn: '2026-11-09' }),
      row(run, cap, { fee: 7, dupPrice: 444_000n, orderPrice: 443_900n }),
      row(run, cap, { dateRead: false }),
    ]) as [number, number, number]
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(c)
    const got = (await repos.ibPendingRepo.get(run, b))!
    expect(got).toMatchObject({
      id: b, runId: run, captureId: cap, side: 'buy', shares: 3, price: 451_500n, fee: 7,
      filledOn: '2026-11-03', dateRead: true, dupPrice: 444_000n, orderPrice: 443_900n, orderKind: null, status: 'pending',
    })
    expect(typeof got.price).toBe('bigint')
    expect(typeof got.orderPrice).toBe('bigint')
    expect(typeof got.dupPrice).toBe('bigint')
    expect(Object.keys(got).sort()).toEqual([
      'captureId', 'createdAt', 'dateRead', 'detectedAt', 'detectedFee', 'detectedFilledOn', 'detectedPrice', 'detectedShares', 'detectedSide',
      'dupPrice', 'fee', 'filledOn', 'id', 'orderKind', 'orderPrice', 'price', 'runId', 'shares', 'side', 'status',
    ])
    expect(got.createdAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
    expect(await repos.ibPendingRepo.get(run, c)).toMatchObject({ fee: null, dupPrice: null, dateRead: false, orderPrice: null })
    expect(await repos.ibPendingRepo.get(other, b)).toBeNull()
    expect(await repos.ibPendingRepo.listForRun(other)).toEqual([])
    expect(await repos.ibPendingRepo.countPending(other)).toBe(0)
  })

  test('insertMany rolls every row back when one cannot be stored', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    await expect(repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap, { shares: 3 }), row(run, cap, { shares: 2 ** 31 })])).rejects.toThrow()
    expect(await repos.ibPendingRepo.listForRun(run)).toEqual([])
    expect(await repos.ibPendingRepo.hasAnyForCapture(cap)).toBe(false)
  })

  test('listForRun orders by day then id and filters by status', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [late, early1, early2] = await repos.ibPendingRepo.insertMany([
      row(run, cap, { filledOn: '2026-11-09' }), row(run, cap), row(run, cap),
    ]) as [number, number, number]
    expect((await repos.ibPendingRepo.listForRun(run)).map((r) => r.id)).toEqual([early1, early2, late])
    expect(await repos.ibPendingRepo.reject(run, late, decideReject(run, late))).toBe(true)
    expect((await repos.ibPendingRepo.listForRun(run, 'pending')).map((r) => r.id)).toEqual([early1, early2])
    expect((await repos.ibPendingRepo.listForRun(run, 'rejected')).map((r) => r.id)).toEqual([late])
    expect(await repos.ibPendingRepo.listForRun(run, 'confirmed')).toEqual([])
    expect(await repos.ibPendingRepo.listForRun(run)).toHaveLength(3)
  })

  test('update changes a pending row and refuses a confirmed or rejected one', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [id, toConfirm, toReject] = await repos.ibPendingRepo.insertMany([
      row(run, cap, { dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n }), row(run, cap), row(run, cap),
    ]) as [number, number, number]
    const patch = { side: 'sell' as const, shares: 5, price: 462_500n, fee: 9, filledOn: '2026-11-04', orderKind: 'average' }
    expect(await repos.ibPendingRepo.update(run, id, patch)).toBe(true)
    const after = (await repos.ibPendingRepo.get(run, id))!
    expect(after).toMatchObject({ ...patch, dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n, status: 'pending' })
    expect(await repos.ibPendingRepo.update(other, id, { ...patch, shares: 99 })).toBe(false)
    expect(await repos.ibPendingRepo.get(run, id)).toEqual(after)

    await repos.ibPendingRepo.confirm(run, toConfirm, fill(run), decide(run, toConfirm))
    await repos.ibPendingRepo.reject(run, toReject, decideReject(run, toReject))
    for (const decided of [toConfirm, toReject]) {
      const before = (await repos.ibPendingRepo.get(run, decided))!
      expect(await repos.ibPendingRepo.update(run, decided, { ...patch, shares: 99 })).toBe(false)
      expect(await repos.ibPendingRepo.get(run, decided)).toEqual(before)
    }
  })

  test('insertMany freezes what the intake wrote and update never touches it', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [id, undated] = await repos.ibPendingRepo.insertMany([
      row(run, cap, { fee: 7 }), row(run, cap, { dateRead: false, filledOn: '2026-11-05' }),
    ]) as [number, number]
    const frozen = { detectedSide: 'buy', detectedShares: 3, detectedPrice: 451_500n, detectedFee: 7, detectedFilledOn: '2026-11-03' }
    const fresh = (await repos.ibPendingRepo.get(run, id))!
    expect(fresh).toMatchObject(frozen)
    expect(fresh.detectedAt).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
    expect(typeof fresh.detectedPrice).toBe('bigint')
    expect(await repos.ibPendingRepo.get(run, undated)).toMatchObject({ detectedFee: null, detectedFilledOn: '2026-11-05', dateRead: false })

    expect(await repos.ibPendingRepo.update(run, id, { side: 'sell', shares: 5, price: 462_500n, fee: null, filledOn: '2026-11-04', orderKind: null })).toBe(true)
    const after = (await repos.ibPendingRepo.get(run, id))!
    expect(after).toMatchObject({ side: 'sell', shares: 5, price: 462_500n, fee: null, filledOn: '2026-11-04', ...frozen })
    expect(after.detectedAt).toBe(fresh.detectedAt)
  })

  test('confirm flips the row and stores the fill in one transaction, and answers null for a row that is not pending', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [id, id2, id3] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]

    const fid = await repos.ibPendingRepo.confirm(run, id, fill(run, { orderKind: 'main', orderPrice: 443_900n }), decide(run, id))
    expect(typeof fid).toBe('number')
    expect(await repos.ibFillRepo.get(run, fid!)).toMatchObject({ source: 'capture', shares: 3, price: 451_500n, fee: 3, orderKind: 'main', orderPrice: 443_900n })
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('confirmed')
    expect(await repos.ibFillRepo.listForRun(run)).toHaveLength(1)

    expect(await repos.ibPendingRepo.confirm(run, id, fill(run), decide(run, id))).toBeNull()
    expect(await repos.ibFillRepo.listForRun(run)).toHaveLength(1)

    expect(await repos.ibPendingRepo.reject(run, id3, decideReject(run, id3))).toBe(true)
    expect(await repos.ibPendingRepo.confirm(run, id3, fill(run), decide(run, id3))).toBeNull()
    expect(await repos.ibFillRepo.listForRun(run)).toHaveLength(1)

    expect(await repos.ibPendingRepo.confirm(other, id2, fill(other), decide(other, id2))).toBeNull()
    expect(await repos.ibFillRepo.listForRun(other)).toEqual([])
    expect((await repos.ibPendingRepo.get(run, id2))!.status).toBe('pending')
  })

  test('confirm rolls back when the fill cannot be stored', async () => {
    const run = await newRun()
    const [id] = await repos.ibPendingRepo.insertMany([row(run, await newCapture(run))]) as [number]
    await expect(repos.ibPendingRepo.confirm(run, id, fill(run, { shares: 2 ** 31 }), decide(run, id))).rejects.toThrow()
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('confirm throws before writing for a fill of another run', async () => {
    const run = await newRun()
    const other = await newRun()
    const [id] = await repos.ibPendingRepo.insertMany([row(run, await newCapture(run))]) as [number]
    await expect(repos.ibPendingRepo.confirm(run, id, fill(other), decide(run, id))).rejects.toThrow('fill.runId')
    expect((await repos.ibPendingRepo.get(run, id))!.status).toBe('pending')
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
    expect(await repos.ibFillRepo.listForRun(other)).toEqual([])
  })

  test('confirmMany flips every row and stores every fill in the order given, in one transaction', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b, c] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
    expect(await repos.ibPendingRepo.confirmMany(run, [])).toEqual([])
    // Stored in the order given, not in the order of the row ids.
    const ids = await repos.ibPendingRepo.confirmMany(run, [manyOf(run, c, fill(run, { shares: 3, orderKind: 'main', orderPrice: 443_900n })), manyOf(run, a, fill(run, { shares: 4, side: 'sell', orderKind: 'take-profit' }))])
    expect(ids).toHaveLength(2)
    expect(ids![0]!).toBeLessThan(ids![1]!)
    expect(await repos.ibFillRepo.get(run, ids![0]!)).toMatchObject({ shares: 3, source: 'capture', orderKind: 'main', orderPrice: 443_900n })
    expect(await repos.ibFillRepo.get(run, ids![1]!)).toMatchObject({ shares: 4, side: 'sell', orderKind: 'take-profit' })
    expect((await repos.ibPendingRepo.get(run, a))!.status).toBe('confirmed')
    expect((await repos.ibPendingRepo.get(run, b))!.status).toBe('pending')
    expect((await repos.ibPendingRepo.get(run, c))!.status).toBe('confirmed')
  })

  test('confirmMany answers null and writes nothing when one row is not waiting', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [a, rejected, c] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
    await repos.ibPendingRepo.reject(run, rejected, decideReject(run, rejected))
    expect(await repos.ibPendingRepo.confirmMany(run, [manyOf(run, a, fill(run)), manyOf(run, rejected, fill(run)), manyOf(run, c, fill(run))])).toBeNull()
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
    expect((await repos.ibPendingRepo.listForRun(run, 'pending')).map((r) => r.id)).toEqual([a, c])
    // A row of another run is not waiting for this one.
    expect(await repos.ibPendingRepo.confirmMany(other, [manyOf(other, a, fill(other))])).toBeNull()
    expect((await repos.ibPendingRepo.get(run, a))!.status).toBe('pending')
  })

  test('confirmMany rolls every flip and fill back when one fill cannot be stored', async () => {
    const run = await newRun()
    const cap = await newCapture(run)
    const [a, b] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap)]) as [number, number]
    await expect(repos.ibPendingRepo.confirmMany(run, [manyOf(run, a, fill(run)), manyOf(run, b, fill(run, { shares: 2 ** 31 }))])).rejects.toThrow()
    expect((await repos.ibPendingRepo.listForRun(run, 'pending')).map((r) => r.id)).toEqual([a, b])
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('confirmMany throws before writing for a fill of another run', async () => {
    const run = await newRun()
    const other = await newRun()
    const [a] = await repos.ibPendingRepo.insertMany([row(run, await newCapture(run))]) as [number]
    await expect(repos.ibPendingRepo.confirmMany(run, [manyOf(run, a, fill(run)), manyOf(run, a, fill(other))])).rejects.toThrow('fill.runId')
    expect((await repos.ibPendingRepo.get(run, a))!.status).toBe('pending')
    expect(await repos.ibFillRepo.listForRun(run)).toEqual([])
  })

  test('reject only moves a pending row', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    const [a, b, c] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
    expect(await repos.ibPendingRepo.reject(other, a, decideReject(other, a))).toBe(false)
    expect(await repos.ibPendingRepo.reject(run, a, decideReject(run, a))).toBe(true)
    expect(await repos.ibPendingRepo.reject(run, a, decideReject(run, a))).toBe(false)
    expect(await repos.ibPendingRepo.confirm(run, b, fill(run), decide(run, b))).not.toBeNull()
    expect(await repos.ibPendingRepo.reject(run, b, decideReject(run, b))).toBe(false)
    expect((await repos.ibPendingRepo.get(run, a))!.status).toBe('rejected')
    expect((await repos.ibPendingRepo.get(run, b))!.status).toBe('confirmed')
    expect((await repos.ibPendingRepo.get(run, c))!.status).toBe('pending')
  })

  test('countPending counts the waiting rows of one run', async () => {
    const run = await newRun()
    const other = await newRun()
    const cap = await newCapture(run)
    expect(await repos.ibPendingRepo.countPending(run)).toBe(0)
    const [a, b] = await repos.ibPendingRepo.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
    await repos.ibPendingRepo.insertMany([row(other, await newCapture(other))])
    expect(await repos.ibPendingRepo.countPending(run)).toBe(3)
    await repos.ibPendingRepo.reject(run, a, decideReject(run, a))
    await repos.ibPendingRepo.confirm(run, b, fill(run), decide(run, b))
    expect(await repos.ibPendingRepo.countPending(run)).toBe(1)
    expect(await repos.ibPendingRepo.countPending(other)).toBe(1)
  })

  test('hasPendingForCapture and hasAnyForCapture follow the status of the rows', async () => {
    const run = await newRun()
    const [none, pend, rej] = [await newCapture(run), await newCapture(run), await newCapture(run)]
    const [, r] = await repos.ibPendingRepo.insertMany([row(run, pend), row(run, rej)]) as [number, number]
    expect(await repos.ibPendingRepo.hasPendingForCapture(none)).toBe(false)
    expect(await repos.ibPendingRepo.hasAnyForCapture(none)).toBe(false)
    expect(await repos.ibPendingRepo.hasPendingForCapture(pend)).toBe(true)
    expect(await repos.ibPendingRepo.hasAnyForCapture(pend)).toBe(true)
    await repos.ibPendingRepo.reject(run, r, decideReject(run, r))
    expect(await repos.ibPendingRepo.hasPendingForCapture(rej)).toBe(false)
    expect(await repos.ibPendingRepo.hasAnyForCapture(rej)).toBe(true)
  })

  test('the answer ib is accepted by capture_choices', async () => {
    const id = await repos.captureChoiceRepo.park({ chatId: 'ib-' + uniq(), messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-11-30' })
    expect(await repos.captureChoiceRepo.answer(id, 'ib')).toBe(true)
    expect((await repos.captureChoiceRepo.get(id))!.answer).toBe('ib')
  })
})
