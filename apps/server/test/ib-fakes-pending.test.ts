import { describe, test, expect } from 'bun:test'
import type { NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { makeChoiceFakes } from './capture-choice-fakes'
import { makeIbFakes } from './ib-fakes'
import { decide, decideReject, manyOf } from './ib-review-fixture'

const row = (runId: number, over: Partial<NewIbPending> = {}): NewIbPending =>
  ({ runId, captureId: 1, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
const fill = (runId: number, over: Partial<NewIbFill> = {}): NewIbFill =>
  ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', orderKind: null, orderPrice: null, ...over })

describe('fake ibPendingRepo behaves like the real one', () => {
  test('insertMany stores the rows and answers their ids in order', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    expect(await r.insertMany([])).toEqual([])
    const [a, b, c] = await r.insertMany([row(7, { filledOn: '2026-11-09' }), row(7, { fee: 7, dupPrice: 444_000n, orderPrice: 443_900n }), row(7, { dateRead: false })]) as [number, number, number]
    expect(a).toBeLessThan(b)
    expect(b).toBeLessThan(c)
    expect(await r.get(7, b)).toMatchObject({ id: b, runId: 7, fee: 7, dupPrice: 444_000n, orderPrice: 443_900n, status: 'pending' })
    expect(await r.get(8, b)).toBeNull()
    expect(await r.listForRun(8)).toEqual([])
    expect(await r.countPending(8)).toBe(0)
  })

  test('listForRun orders by day then id and filters by status', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [late, early1, early2] = await r.insertMany([row(7, { filledOn: '2026-11-09' }), row(7), row(7)]) as [number, number, number]
    expect((await r.listForRun(7)).map((x) => x.id)).toEqual([early1, early2, late])
    expect(await r.reject(7, late, decideReject(7, late))).toBe(true)
    expect((await r.listForRun(7, 'pending')).map((x) => x.id)).toEqual([early1, early2])
    expect((await r.listForRun(7, 'rejected')).map((x) => x.id)).toEqual([late])
    expect(await r.listForRun(7, 'confirmed')).toEqual([])
    expect(await r.listForRun(7)).toHaveLength(3)
  })

  test('update changes a pending row and refuses a confirmed or rejected one', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [id, toConfirm, toReject] = await r.insertMany([row(7, { dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n }), row(7), row(7)]) as [number, number, number]
    const patch = { side: 'sell' as const, shares: 5, price: 462_500n, fee: 9, filledOn: '2026-11-04', orderKind: 'average' }
    expect(await r.update(7, id, patch)).toBe(true)
    const after = (await r.get(7, id))!
    expect(after).toMatchObject({ ...patch, dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n, status: 'pending' })
    expect(await r.update(8, id, { ...patch, shares: 99 })).toBe(false)
    expect(await r.get(7, id)).toEqual(after)
    await r.confirm(7, toConfirm, fill(7), decide(7, toConfirm))
    await r.reject(7, toReject, decideReject(7, toReject))
    for (const decided of [toConfirm, toReject]) {
      const before = (await r.get(7, decided))!
      expect(await r.update(7, decided, { ...patch, shares: 99 })).toBe(false)
      expect(await r.get(7, decided)).toEqual(before)
    }
  })

  test('insertMany freezes what the intake wrote and update never touches it', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [id, undated] = await r.insertMany([row(7, { fee: 7 }), row(7, { dateRead: false, filledOn: '2026-11-05' })]) as [number, number]
    const frozen = { detectedSide: 'buy', detectedShares: 3, detectedPrice: 451_500n, detectedFee: 7, detectedFilledOn: '2026-11-03' }
    const fresh = (await r.get(7, id))!
    expect(fresh).toMatchObject(frozen)
    expect(fresh.detectedAt).not.toBeNull()
    expect(await r.get(7, undated)).toMatchObject({ detectedFee: null, detectedFilledOn: '2026-11-05', dateRead: false })

    expect(await r.update(7, id, { side: 'sell', shares: 5, price: 462_500n, fee: null, filledOn: '2026-11-04', orderKind: null })).toBe(true)
    const after = (await r.get(7, id))!
    expect(after).toMatchObject({ side: 'sell', shares: 5, price: 462_500n, fee: null, filledOn: '2026-11-04', ...frozen })
    expect(after.detectedAt).toBe(fresh.detectedAt)
  })

  test('confirm flips the row and stores the fill in one transaction, and answers null for a row that is not pending', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [id, id2, id3] = await r.insertMany([row(7), row(7), row(7)]) as [number, number, number]
    const fid = await r.confirm(7, id, fill(7, { orderKind: 'main', orderPrice: 443_900n }), decide(7, id))
    expect(typeof fid).toBe('number')
    expect(await f.repos.ibFillRepo.get(7, fid!)).toMatchObject({ source: 'capture', orderKind: 'main', orderPrice: 443_900n })
    expect((await r.get(7, id))!.status).toBe('confirmed')
    expect(f.fills).toHaveLength(1)

    expect(await r.confirm(7, id, fill(7), decide(7, id))).toBeNull()
    expect(await r.reject(7, id3, decideReject(7, id3))).toBe(true)
    expect(await r.confirm(7, id3, fill(7), decide(7, id3))).toBeNull()
    expect(await r.confirm(8, id2, fill(8), decide(8, id2))).toBeNull()
    expect(f.fills).toHaveLength(1)
    expect((await r.get(7, id2))!.status).toBe('pending')
  })

  test('two confirms started together on one pending row give one fill id and one null', async () => {
    const f = makeIbFakes()
    const [id] = await f.repos.ibPendingRepo.insertMany([row(7)])
    const results = await Promise.all([f.repos.ibPendingRepo.confirm(7, id!, fill(7), decide(7, id!)), f.repos.ibPendingRepo.confirm(7, id!, fill(7), decide(7, id!))])
    expect(results.filter((x) => x === null)).toHaveLength(1)
    expect(results.filter((x) => typeof x === 'number')).toHaveLength(1)
    expect(f.fills).toHaveLength(1)
  })

  test('confirm rolls back when the fill cannot be stored', async () => {
    const f = makeIbFakes()
    const [id] = await f.repos.ibPendingRepo.insertMany([row(7)])
    f.repos.ibFillRepo.insert = async () => { throw new Error('insert failed') }
    await expect(f.repos.ibPendingRepo.confirm(7, id!, fill(7), decide(7, id!))).rejects.toThrow('insert failed')
    expect((await f.repos.ibPendingRepo.get(7, id!))!.status).toBe('pending')
    expect(f.fills).toHaveLength(0)
  })

  test('confirmMany stores every fill in the order given and flips every row, or answers null and writes nothing', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [a, b, c] = await r.insertMany([row(7), row(7), row(7)]) as [number, number, number]
    expect(await r.confirmMany(7, [])).toEqual([])
    await r.reject(7, b, decideReject(7, b))
    expect(await r.confirmMany(7, [manyOf(7, a, fill(7)), manyOf(7, b, fill(7))])).toBeNull()
    expect(await r.confirmMany(8, [manyOf(8, a, fill(8))])).toBeNull()
    expect(f.fills).toHaveLength(0)
    expect((await r.get(7, a))!.status).toBe('pending')
    const ids = await r.confirmMany(7, [manyOf(7, c, fill(7, { shares: 3, orderKind: 'main' })), manyOf(7, a, fill(7, { shares: 4, orderKind: 'quarter' }))])
    expect(ids).toHaveLength(2)
    expect(ids![0]!).toBeLessThan(ids![1]!)
    expect(f.fills.map((x) => x.shares)).toEqual([3, 4])
    expect([(await r.get(7, a))!.status, (await r.get(7, c))!.status]).toEqual(['confirmed', 'confirmed'])
  })

  test('confirmMany rolls every flip and fill back when a fill cannot be stored', async () => {
    const f = makeIbFakes()
    const [a, b] = await f.repos.ibPendingRepo.insertMany([row(7), row(7)]) as [number, number]
    const insert = f.repos.ibFillRepo.insert
    let calls = 0
    f.repos.ibFillRepo.insert = async (x) => { if (++calls === 2) throw new Error('insert failed'); return insert(x) }
    await expect(f.repos.ibPendingRepo.confirmMany(7, [manyOf(7, a, fill(7)), manyOf(7, b, fill(7))])).rejects.toThrow('insert failed')
    expect((await f.repos.ibPendingRepo.listForRun(7, 'pending')).map((x) => x.id)).toEqual([a, b])
    expect(f.fills).toHaveLength(0)
  })

  test('confirmMany throws before writing for a fill of another run', async () => {
    const f = makeIbFakes()
    const [a] = await f.repos.ibPendingRepo.insertMany([row(7)])
    await expect(f.repos.ibPendingRepo.confirmMany(7, [manyOf(7, a!, fill(7)), manyOf(7, a!, fill(8))])).rejects.toThrow('fill.runId')
    expect((await f.repos.ibPendingRepo.get(7, a!))!.status).toBe('pending')
    expect(f.fills).toHaveLength(0)
  })

  test('confirm throws before writing for a fill of another run', async () => {
    const f = makeIbFakes()
    const [id] = await f.repos.ibPendingRepo.insertMany([row(7)])
    await expect(f.repos.ibPendingRepo.confirm(7, id!, fill(8), decide(7, id!))).rejects.toThrow('fill.runId')
    expect((await f.repos.ibPendingRepo.get(7, id!))!.status).toBe('pending')
    expect(f.fills).toHaveLength(0)
  })

  test('reject only moves a pending row', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [a, b, c] = await r.insertMany([row(7), row(7), row(7)]) as [number, number, number]
    expect(await r.reject(8, a, decideReject(8, a))).toBe(false)
    expect(await r.reject(7, a, decideReject(7, a))).toBe(true)
    expect(await r.reject(7, a, decideReject(7, a))).toBe(false)
    expect(await r.confirm(7, b, fill(7), decide(7, b))).not.toBeNull()
    expect(await r.reject(7, b, decideReject(7, b))).toBe(false)
    expect((await r.get(7, a))!.status).toBe('rejected')
    expect((await r.get(7, b))!.status).toBe('confirmed')
    expect((await r.get(7, c))!.status).toBe('pending')
  })

  test('countPending counts the waiting rows of one run', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [a, b] = await r.insertMany([row(7), row(7), row(7), row(8)]) as [number, number]
    expect(await r.countPending(7)).toBe(3)
    await r.reject(7, a, decideReject(7, a))
    await r.confirm(7, b, fill(7), decide(7, b))
    expect(await r.countPending(7)).toBe(1)
    expect(await r.countPending(8)).toBe(1)
  })

  test('hasPendingForCapture and hasAnyForCapture follow the status of the rows', async () => {
    const f = makeIbFakes()
    const r = f.repos.ibPendingRepo
    const [, rej] = await r.insertMany([row(7, { captureId: 2 }), row(7, { captureId: 3 })]) as [number, number]
    await r.reject(7, rej, decideReject(7, rej))
    expect(await Promise.all([1, 2, 3].map((id) => r.hasPendingForCapture(id)))).toEqual([false, true, false])
    expect(await Promise.all([1, 2, 3].map((id) => r.hasAnyForCapture(id)))).toEqual([false, true, true])
  })

  test('the fake store lists the pending rows next to the fills', async () => {
    const f = makeIbFakes()
    await f.repos.ibPendingRepo.insertMany([row(7)])
    expect(f.pending).toHaveLength(1)
  })
})

describe('fake captureChoiceRepo accepts the answer ib', () => {
  test('answer ib claims the row once', async () => {
    const c = makeChoiceFakes()
    const id = await c.captureChoiceRepo.park({ chatId: 'c', messageId: 1, pinnedRunId: null, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-11-30' })
    expect(await c.captureChoiceRepo.answer(id, 'ib', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    expect((await c.captureChoiceRepo.get(id))!.answer).toBe('ib')
    expect(await c.captureChoiceRepo.answer(id, 'mr', new Date('2000-01-01T00:00:00Z'))).toBe(false)
  })
})
