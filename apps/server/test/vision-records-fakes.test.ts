import { describe, expect, test } from 'bun:test'
import type { NewCaptureRead, NewVisionCall } from '../src/domain/vision-records-types'
import { FAKE_TX, makeVisionRecordsFake } from './vision-records-fakes'

const call: NewVisionCall = { source: 'web', purpose: 'read', strategy: 'vr', runId: 4, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' }
const read = (visionCallId: number, over: Partial<NewCaptureRead> = {}): NewCaptureRead => ({
  visionCallId, captureId: null, position: 0, side: 'buy', ticker: 'QLD', shares: 1, price: 250_000n, fee: null, filledOn: null, orderType: null, orderPrice: null,
  orderPriceRead: false, orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null, ...over,
})

describe('the fake vision records repositories follow the real ones', () => {
  test('a call (with or without a transaction) and its reads are stored with ascending ids', async () => {
    const f = makeVisionRecordsFake()
    const a = await f.visionCallRepo.insert(call)
    const b = await f.visionCallRepo.insert(FAKE_TX, call)
    expect([a, b]).toEqual([1, 2])
    expect(await f.captureReadRepo.insertMany(FAKE_TX, [read(a, { captureId: 3 }), read(a, { captureId: 3, position: 1 })])).toEqual([1, 2])
    expect((await f.captureReadRepo.listForCaptures([3])).map((r) => r.position)).toEqual([0, 1])
    expect(f.reads[0]).toMatchObject({ legacy: false, sampleExpected: false })
  })

  test('reads can be written without a transaction', async () => {
    const f = makeVisionRecordsFake()
    expect(await f.captureReadRepo.insertMany([read(1), read(1, { position: 1 })])).toEqual([1, 2])
    expect(f.reads).toHaveLength(2)
  })

  test('the (strategy, pending id) pair is unique and a refused batch writes nothing', async () => {
    const f = makeVisionRecordsFake()
    await f.captureReadRepo.insertMany(FAKE_TX, [read(1, { pendingStrategy: 'vr', pendingId: 9 })])
    await expect(f.captureReadRepo.insertMany(FAKE_TX, [read(1), read(1, { pendingStrategy: 'vr', pendingId: 9 })])).rejects.toThrow('duplicate pending read')
    expect(f.reads).toHaveLength(1)
    await f.captureReadRepo.insertMany(FAKE_TX, [read(1, { pendingStrategy: 'ib', pendingId: 9 })])
    expect([...(await f.captureReadRepo.forPending('vr', [9, 10])).keys()]).toEqual([9])
  })

  test('update changes a read, and listSetAside keeps a run\'s reads of the newest call until their day passes', async () => {
    const f = makeVisionRecordsFake(new Map([[5, 4]]))
    const [old, fresh] = [await f.visionCallRepo.insert(call), await f.visionCallRepo.insert(call)]
    const [stale, keep] = await f.captureReadRepo.insertMany(FAKE_TX, [
      read(old, { captureId: 5, disposition: 'set-aside', setAsideUntil: '2026-12-31' }),
      read(fresh, { captureId: 5, disposition: 'set-aside', setAsideUntil: '2026-12-31' }),
    ]) as [number, number]
    expect((await f.captureReadRepo.listSetAside(4, '2026-12-31')).map((r) => r.id)).toEqual([keep])
    expect(await f.captureReadRepo.listSetAside(4, '2027-01-01')).toEqual([])
    expect(await f.captureReadRepo.listSetAside(9, '2026-12-01')).toEqual([])
    await f.captureReadRepo.update(FAKE_TX, keep, { disposition: 'row', pendingStrategy: 'vr', pendingId: 2, sampleExpected: true })
    expect(f.reads.find((r) => r.id === keep)).toMatchObject({ disposition: 'row', pendingStrategy: 'vr', pendingId: 2, sampleExpected: true })
    expect(f.reads.find((r) => r.id === stale)!.disposition).toBe('set-aside')
  })

  test('latestForReads returns the decision with the highest id', async () => {
    const f = makeVisionRecordsFake()
    await f.visionDecisionRepo.insert(FAKE_TX, { readId: 1, captureId: null, runId: 4, outcome: 'rejected', final: null, feeOverridden: false })
    const second = await f.visionDecisionRepo.insert(FAKE_TX, { readId: 1, captureId: null, runId: 4, outcome: 'confirmed', final: { side: 'buy', shares: 1, price: 1n, filledOn: '2026-11-03', fee: 0 }, feeOverridden: false })
    const latest = (await f.visionDecisionRepo.latestForReads([1, 2])).get(1)!
    expect(latest).toMatchObject({ id: second, outcome: 'confirmed', final: { orderPrice: null } })
  })
})
