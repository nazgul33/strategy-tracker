import { describe, expect, test } from 'bun:test'
import type { NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { makeIbFakes } from './ib-fakes'
import { decide, decideReject, decisionFor } from './ib-review-fixture'
import { makeVisionRecordsFake } from './vision-records-fakes'

const fill = (runId: number): NewIbFill =>
  ({ runId, side: 'buy', shares: 1, price: 500_000n, fee: 3, filledOn: '2027-01-04', source: 'capture', orderKind: null, orderPrice: null })
const row = (runId: number): NewIbPending =>
  ({ runId, captureId: 7, side: 'buy', shares: 1, price: 500_000n, fee: null, filledOn: '2027-01-04', dateRead: true, dupPrice: null, orderPrice: null })

describe('the fake waiting-fill repository rolls a failed decision back to exactly the state before it', () => {
  test('a decision that was there before a confirm that throws is still there, and so is the row\'s pending status and the keep flag', async () => {
    const records = makeVisionRecordsFake()
    const images = [{ captureId: 7, keep: false }]
    const f = makeIbFakes({ images, records })
    const runId = 1
    const [a, b] = await f.repos.ibPendingRepo.insertMany([row(runId), row(runId)]) as [number, number]
    await records.visionDecisionRepo.insert({} as never, decisionFor(runId, 99))
    const before = structuredClone(records.decisions)

    f.repos.ibFillRepo.insert = async () => { throw new Error('fill-down') }
    await expect(f.repos.ibPendingRepo.confirm(runId, a, fill(runId), decide(runId, a, 7, true))).rejects.toThrow('fill-down')
    expect(records.decisions).toEqual(before)
    expect(images[0]!.keep).toBe(false)
    expect((await f.repos.ibPendingRepo.get(runId, a))!.status).toBe('pending')

    await expect(f.repos.ibPendingRepo.writeDay(runId, { deleteIds: [], confirm: [b, a].map((id) => ({ id, fill: fill(runId), record: decide(runId, id).record })), clear: [] })).rejects.toThrow('fill-down')
    expect(records.decisions).toEqual(before)
    expect((await f.repos.ibPendingRepo.listForRun(runId)).map((p) => p.status)).toEqual(['pending', 'pending'])
    expect(f.fills).toEqual([])
  })

  test('a decision that cannot be written leaves the row pending and no fill', async () => {
    const records = makeVisionRecordsFake()
    const f = makeIbFakes({ images: [{ captureId: 7, keep: false }], records })
    const runId = 1
    const [a] = await f.repos.ibPendingRepo.insertMany([row(runId)]) as [number]
    records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    await expect(f.repos.ibPendingRepo.confirm(runId, a, fill(runId), decide(runId, a))).rejects.toThrow('decision-down')
    expect((await f.repos.ibPendingRepo.get(runId, a))!.status).toBe('pending')
    expect(f.fills).toEqual([])
  })
})

describe('the fake waiting-fill repository and a screenshot that is gone', () => {
  test('a decision books, flips and writes its decision as ever; there is no image to keep', async () => {
    const records = makeVisionRecordsFake()
    const images: { captureId: number; keep: boolean }[] = []
    const f = makeIbFakes({ images, records })
    const runId = 1
    const [a, b] = await f.repos.ibPendingRepo.insertMany([row(runId), row(runId)]) as [number, number]
    expect(await f.repos.ibPendingRepo.confirm(runId, a, fill(runId), decide(runId, a, 7, true))).not.toBeNull()
    expect(await f.repos.ibPendingRepo.reject(runId, b, decideReject(runId, b, 7, true))).toBe(true)
    expect((await f.repos.ibPendingRepo.listForRun(runId)).map((p) => p.status)).toEqual(['confirmed', 'rejected'])
    expect(f.fills).toHaveLength(1)
    expect(records.decisions.map((d) => d.outcome)).toEqual(['confirmed', 'rejected'])
    expect(images).toEqual([])
  })
})
