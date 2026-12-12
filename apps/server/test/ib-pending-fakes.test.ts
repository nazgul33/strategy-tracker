import { describe, expect, test } from 'bun:test'
import type { NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { FAKE_CREATED_AT } from './booking-fakes'
import { makeIbFakes } from './ib-fakes'
import { decide, decideReject, manyOf, reviewFor } from './ib-review-fixture'

const fill = (runId: number): NewIbFill =>
  ({ runId, side: 'buy', shares: 1, price: 500_000n, fee: 3, filledOn: '2027-01-04', source: 'capture', orderKind: null, orderPrice: null })
const row = (runId: number): NewIbPending =>
  ({ runId, captureId: 7, side: 'buy', shares: 1, price: 500_000n, fee: null, filledOn: '2027-01-04', dateRead: true, dupPrice: null, orderPrice: null })

describe('the fake waiting-fill repository rolls a failed decision back to exactly the state before it', () => {
  test('a record that was there before a confirm that throws is still there, and so is the row\'s pending status', async () => {
    const f = makeIbFakes({ images: [{ captureId: 7, keep: false }] })
    const runId = 1
    const [a, b] = await f.repos.ibPendingRepo.insertMany([row(runId), row(runId)]) as [number, number]
    f.visionReviews.push({ ...reviewFor(runId, a), id: 99, createdAt: FAKE_CREATED_AT })
    const before = structuredClone(f.visionReviews)

    await expect(f.repos.ibPendingRepo.confirm(runId, a, fill(runId), decide(runId, a))).rejects.toThrow('duplicate pending_fill_id')
    expect(f.visionReviews).toEqual(before)
    expect((await f.repos.ibPendingRepo.get(runId, a))!.status).toBe('pending')

    await expect(f.repos.ibPendingRepo.confirmMany(runId, [manyOf(runId, b, fill(runId)), manyOf(runId, a, fill(runId))])).rejects.toThrow('duplicate pending_fill_id')
    expect(f.visionReviews).toEqual(before)
    expect((await f.repos.ibPendingRepo.listForRun(runId)).map((p) => p.status)).toEqual(['pending', 'pending'])
    expect(f.fills).toEqual([])
  })
})

describe('the fake waiting-fill repository and a screenshot that is gone', () => {
  test('a decision books and flips as ever but writes no record and no keep: a discard committed first', async () => {
    const f = makeIbFakes({ images: [] })
    const runId = 1
    const [a, b] = await f.repos.ibPendingRepo.insertMany([row(runId), row(runId)]) as [number, number]
    expect(await f.repos.ibPendingRepo.confirm(runId, a, fill(runId), decide(runId, a, 7, true))).not.toBeNull()
    expect(await f.repos.ibPendingRepo.reject(runId, b, decideReject(runId, b, 7, true))).toBe(true)
    expect((await f.repos.ibPendingRepo.listForRun(runId)).map((p) => p.status)).toEqual(['confirmed', 'rejected'])
    expect(f.fills).toHaveLength(1)
    expect(f.visionReviews).toEqual([])
  })
})
