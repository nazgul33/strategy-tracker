import { describe, test, expect, spyOn } from 'bun:test'
import { emptyState } from '@st/core'
import { parseUsd } from '@st/core/money'
import type { ExtractResult, RawFill } from '@st/ingest'
import { confirmMrPendingFill, ingestMrCapture, rejectMrPendingFill, type FillBookingDeps, type PendingFillRow } from '../src/domain/mr/booking'
import { fakeRepos, silentNotifier } from './booking-fakes'
import { PNG, TODAY, buys, decisionsOf, setup } from './mr-decisions-fixture'
import { makeVisionRecordsFake } from './vision-records-fakes'

const rowOf = (f: Awaited<ReturnType<typeof setup>>['f'], id: number) => f._stores.pending.find((p: any) => p.id === id)!

describe('an MR confirm writes its decision in the same transaction', () => {
  test('a confirmed fill writes a confirmed decision for its read, with the booked values and the read\'s order price', async () => {
    const { f, records, deps, ids, runId, captureId } = await setup(2)
    await confirmMrPendingFill(ids[0]!, null, deps)
    const [d] = decisionsOf(records)
    expect(decisionsOf(records)).toHaveLength(1)
    expect(d).toMatchObject({ readId: records.reads[0]!.id, captureId, runId, outcome: 'confirmed', feeOverridden: false })
    expect(d!.final).toEqual({ side: 'buy', shares: 1, price: parseUsd('10.00'), filledOn: '2026-11-04', fee: 5, orderPrice: null })
    expect(f._stores.fills).toHaveLength(1)
  })

  test('a failing decision write leaves the row waiting, books nothing and keeps nothing', async () => {
    const { f, records, deps, ids, captureId } = await setup(1)
    records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    await expect(confirmMrPendingFill(ids[0]!, null, deps, { keepImage: true })).rejects.toThrow('decision-down')
    expect(rowOf(f, ids[0]!).status).toBe('pending')
    expect(f._stores.fills).toHaveLength(0)
    expect(f._stores.ledger).toHaveLength(0)
    expect(f._stores.captureImages[0]).toMatchObject({ captureId, keep: false })
  })

  test('a retry after a failed decision write books once and writes one decision', async () => {
    const { f, records, deps, ids } = await setup(1)
    const insert = records.visionDecisionRepo.insert
    records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    await expect(confirmMrPendingFill(ids[0]!, null, deps)).rejects.toThrow('decision-down')
    records.visionDecisionRepo.insert = insert
    await confirmMrPendingFill(ids[0]!, null, deps)
    expect(decisionsOf(records)).toHaveLength(1)
    expect(f._stores.fills).toHaveLength(1)
  })

  test('operator corrections are written as the final values, next to the read, and count as edited', async () => {
    const { f, records, deps, ids } = await setup(2)
    await confirmMrPendingFill(ids[0]!, { shares: 5, price: '10.50', feeCents: null }, deps)
    const [d] = decisionsOf(records)
    expect(d!.final).toMatchObject({ shares: 5, price: parseUsd('10.50'), fee: f._stores.fills[0]!.fee })
    expect(f._stores.fills[0]!.fee).not.toBe(5)
    // the fee was read (5) and cleared: the owner's input differs from the read
    expect(d!.feeOverridden).toBe(true)
    expect(records.reads[0]).toMatchObject({ shares: 1, price: parseUsd('10.00'), fee: 5 })
  })

  test('a row with no read (no call at intake) books and writes no decision, and a requested keep is still raised', async () => {
    const f = fakeRepos()
    const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'nr', poolCents: 10_000_000, costPpm: 100, initialRunState: emptyState(6) })
    const ext: ExtractResult = { ok: true, fills: buys(1) }
    const out = await ingestMrCapture(runId, PNG, ext, deps) as { pending: PendingFillRow[] }
    await confirmMrPendingFill(out.pending[0]!.id, null, deps, { keepImage: true })
    expect(f._stores.records.decisions).toHaveLength(0)
    expect(f._stores.fills).toHaveLength(1)
    expect(f._stores.captureImages[0]!.keep).toBe(true)
  })

  test('the confirm answers nothing to report: no archive flag, and a booking refused writes no decision', async () => {
    const { f, records, deps, ids } = await setup(1)
    expect(await confirmMrPendingFill(ids[0]!, null, deps)).toBeUndefined()
    const second = await setup(1, 'mr2')
    await expect(confirmMrPendingFill(second.ids[0]!, { side: 'sell' }, second.deps, { keepImage: true })).rejects.toMatchObject({ kind: 'no-bucket-for-sell' })
    expect(decisionsOf(second.records)).toHaveLength(0)
    expect(rowOf(second.f, second.ids[0]!).status).toBe('pending')
    expect(second.f._stores.captureImages[0]!.keep).toBe(false)
    void f; void records
  })
})

describe('the keep flag', () => {
  test('keepImage raises the flag in the flip\'s transaction, before the booking writes its fill', async () => {
    const { f, deps, ids, captureId } = await setup(1)
    const order: string[] = []
    const insert = f.repos.fillRepo.insert
    f.repos.fillRepo.insert = async (fill) => { order.push(f._stores.captureImages[0]!.keep ? 'fill-after-keep' : 'fill-before-keep'); await insert(fill) }
    await confirmMrPendingFill(ids[0]!, null, deps, { keepImage: true })
    expect(order).toEqual(['fill-after-keep'])
    expect(f._stores.captureImages[0]).toMatchObject({ captureId, keep: true })
  })

  test.each([
    ['invalid-fill-date', { filledOn: '2026-02-30' }],
    ['fill-date-in-future', { filledOn: '2026-11-07' }],
    ['bucket-not-held', { side: 'sell' as const, bucketIdx: 0 }],
  ])('a confirm refused with %s does not keep the image', async (kind, overrides) => {
    const { f, records, deps, ids } = await setup(1)
    await expect(confirmMrPendingFill(ids[0]!, overrides, deps, { keepImage: true })).rejects.toMatchObject({ kind })
    expect(rowOf(f, ids[0]!).status).toBe('pending')
    expect(f._stores.captureImages[0]!.keep).toBe(false)
    expect(f._stores.fills).toHaveLength(0)
    expect(decisionsOf(records)).toHaveLength(0)
  })

  test('a refused confirm that asked for no keep leaves a kept image kept: the flag is only ever raised', async () => {
    const { f, deps, ids, captureId } = await setup(2)
    await confirmMrPendingFill(ids[0]!, null, deps, { keepImage: true })
    await expect(confirmMrPendingFill(ids[1]!, { filledOn: '2026-02-30' }, deps)).rejects.toMatchObject({ kind: 'invalid-fill-date' })
    expect(f._stores.captureImages[0]).toMatchObject({ captureId, keep: true })
  })

  test('a lost decide race books nothing', async () => {
    const { f, deps, ids } = await setup(1)
    f.repos.pendingRepo.decide = async () => false
    await expect(confirmMrPendingFill(ids[0]!, null, deps, { keepImage: true })).rejects.toThrow('pending-not-pending')
    expect(f._stores.fills).toHaveLength(0)
  })

  test('a ticker mismatch keeps nothing', async () => {
    const { f, deps, ids } = await setup(1)
    rowOf(f, ids[0]!).ticker = 'MSFT'
    await expect(confirmMrPendingFill(ids[0]!, null, deps, { keepImage: true })).rejects.toThrow('ticker-mismatch')
    expect(f._stores.captureImages[0]!.keep).toBe(false)
  })
})

describe('the image rule after an MR decision', () => {
  test('the image goes with the last waiting row when nothing keeps it; the decisions stay', async () => {
    const { f, records, deps, ids, captureId } = await setup(2)
    await confirmMrPendingFill(ids[0]!, null, deps)
    expect(f._stores.captureImages.some((i: any) => i.captureId === captureId)).toBe(true)
    await confirmMrPendingFill(ids[1]!, null, deps)
    expect(f._stores.captureImages).toHaveLength(0)
    expect(decisionsOf(records)).toHaveLength(2)
    expect(records.reads).toHaveLength(2)
  })

  test('keepImage on any fill keeps the image and every decision of that capture', async () => {
    const { f, records, deps, ids, captureId } = await setup(3)
    await confirmMrPendingFill(ids[0]!, null, deps)
    await confirmMrPendingFill(ids[1]!, null, deps)
    await confirmMrPendingFill(ids[2]!, null, deps, { keepImage: true })
    expect(f._stores.captureImages).toHaveLength(1)
    expect(f._stores.captureImages[0]).toMatchObject({ captureId, keep: true })
    expect(decisionsOf(records).map((d) => d.readId)).toEqual(records.reads.map((r) => r.id))
  })

  test('keep is sticky: a later sibling that asks for no keep changes nothing', async () => {
    const { f, deps, ids } = await setup(2)
    await confirmMrPendingFill(ids[0]!, null, deps, { keepImage: true })
    await confirmMrPendingFill(ids[1]!, null, deps, { keepImage: false })
    expect(f._stores.captureImages).toHaveLength(1)
    expect(f._stores.captureImages[0]!.keep).toBe(true)
  })

  test('a capture with a fill still waiting keeps its image', async () => {
    const { f, deps, ids, captureId } = await setup(2)
    await confirmMrPendingFill(ids[0]!, null, deps, { keepImage: false })
    expect(f._stores.captureImages.some((i: any) => i.captureId === captureId)).toBe(true)
    expect(await f.repos.pendingRepo.hasLiveForCapture(captureId)).toBe(true)
  })

  test('a set-aside read still listed, or a test sample mark, keeps the image of a finished capture', async () => {
    const aside = await setup(1, 'aside')
    await aside.records.captureReadRepo.insertMany([{
      visionCallId: 1, captureId: aside.captureId, position: 5, side: 'buy', ticker: 'AAPL', shares: 1, price: 1n, fee: null, filledOn: null, orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: 'set-aside', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: '2026-11-20',
    }])
    await confirmMrPendingFill(aside.ids[0]!, null, aside.deps)
    expect(aside.f._stores.captureImages).toHaveLength(1)

    const sample = await setup(1, 'sample')
    sample.f._stores.sampleMarked.add(sample.captureId)
    await confirmMrPendingFill(sample.ids[0]!, null, sample.deps)
    expect(sample.f._stores.captureImages).toHaveLength(1)
  })

  test('an image delete that fails after the decision is logged and the confirm stands', async () => {
    const { f, deps, ids } = await setup(1)
    f.repos.captureImageRepo.deleteFor = async () => { throw new Error('delete-down') }
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await confirmMrPendingFill(ids[0]!, null, deps)
      expect(String(err.mock.calls[0]!.join(' '))).toContain('delete-down')
    } finally { err.mockRestore() }
    expect(f._stores.fills).toHaveLength(1)
    expect(rowOf(f, ids[0]!).status).toBe('confirmed')
  })
})

describe('an MR reject writes rejected', () => {
  test('a rejected fill writes a rejected decision with no final values and no fee override', async () => {
    const { records, deps, ids, runId, captureId } = await setup(2)
    expect(await rejectMrPendingFill(ids[0]!, deps, { keepImage: true })).toBe(true)
    expect(decisionsOf(records)).toMatchObject([{ readId: records.reads[0]!.id, captureId, runId, outcome: 'rejected', final: null, feeOverridden: false }])
  })

  test('resolves false for a missing or already handled row and writes nothing', async () => {
    const { records, deps, ids } = await setup(2)
    expect(await rejectMrPendingFill(999, deps)).toBe(false)
    expect(await rejectMrPendingFill(ids[0]!, deps)).toBe(true)
    expect(await rejectMrPendingFill(ids[0]!, deps)).toBe(false)
    expect(decisionsOf(records)).toHaveLength(1)
  })

  test('a failing decision write leaves the row waiting and the image unkept', async () => {
    const { f, records, deps, ids } = await setup(1)
    records.visionDecisionRepo.insert = async () => { throw new Error('decision-down') }
    await expect(rejectMrPendingFill(ids[0]!, deps, { keepImage: true })).rejects.toThrow('decision-down')
    expect(rowOf(f, ids[0]!).status).toBe('pending')
    expect(f._stores.captureImages[0]!.keep).toBe(false)
  })

  test('the last reject of an unkept capture drops its image and keeps the decisions; a reject with keepImage keeps the image', async () => {
    const a = await setup(2, 'a')
    await rejectMrPendingFill(a.ids[0]!, a.deps)
    expect(a.f._stores.captureImages).toHaveLength(1)
    await rejectMrPendingFill(a.ids[1]!, a.deps)
    expect(a.f._stores.captureImages).toHaveLength(0)
    expect(decisionsOf(a.records)).toHaveLength(2)
    const b = await setup(1, 'b')
    await rejectMrPendingFill(b.ids[0]!, b.deps, { keepImage: true })
    expect(b.f._stores.captureImages[0]).toMatchObject({ keep: true })
  })
})

describe('the fee of a decision: set only when the owner\'s fee differs from the read', () => {
  async function feeless(name: string) {
    const records = makeVisionRecordsFake()
    const f = fakeRepos(records)
    const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: silentNotifier }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name, poolCents: 10_000_000, costPpm: 100, initialRunState: emptyState(6) })
    const fills: RawFill[] = [{ side: 'buy', ticker: 'AAPL', shares: 10, price: '100.00', date: '2026-11-04' }]
    const out = await ingestMrCapture(runId, PNG, { ok: true, fills }, { ...deps, call: { id: 1, positionOf: (x) => fills.indexOf(x) } }) as { pending: PendingFillRow[] }
    return { f, records, deps, id: out.pending[0]!.id }
  }

  test('a feeless read confirmed as it stands books the run\'s fee and is not an override', async () => {
    const { f, records, deps, id } = await feeless('f1')
    await confirmMrPendingFill(id, null, deps)
    expect(decisionsOf(records)[0]).toMatchObject({ feeOverridden: false })
    expect(decisionsOf(records)[0]!.final!.fee).toBeGreaterThan(0)
    expect(f._stores.fills[0]!.fee).toBe(decisionsOf(records)[0]!.final!.fee)
  })

  test('feeCents null on a feeless read discards nothing: not an override; a typed fee is', async () => {
    const cleared = await feeless('f2')
    await confirmMrPendingFill(cleared.id, { feeCents: null }, cleared.deps)
    expect(decisionsOf(cleared.records)[0]).toMatchObject({ feeOverridden: false })
    const typed = await feeless('f3')
    await confirmMrPendingFill(typed.id, { feeCents: 999 }, typed.deps)
    expect(decisionsOf(typed.records)[0]).toMatchObject({ feeOverridden: true })
    expect(decisionsOf(typed.records)[0]!.final!.fee).toBe(999)
  })

  test('a fee read and typed back unchanged is not an override; cleared (recomputed) it is', async () => {
    const same = await setup(1, 'f4')
    await confirmMrPendingFill(same.ids[0]!, { feeCents: 5 }, same.deps)
    expect(decisionsOf(same.records)[0]).toMatchObject({ feeOverridden: false })
    const cleared = await setup(1, 'f5')
    await confirmMrPendingFill(cleared.ids[0]!, { feeCents: null }, cleared.deps)
    expect(decisionsOf(cleared.records)[0]).toMatchObject({ feeOverridden: true })
  })
})

describe('the decision does not hold up the booking\'s notifications', () => {
  async function sellEmptyingBucket() {
    const records = makeVisionRecordsFake()
    const f = fakeRepos(records)
    const notified: number[] = []
    const deps: FillBookingDeps = { repos: f.repos, today: TODAY, notify: { ...silentNotifier, siblingCancelled: async (_r, o) => { notified.push(o.id) } } }
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'nt', poolCents: 10_000_000, costPpm: 100, initialRunState: emptyState(4) })
    const fills: RawFill[] = [
      { side: 'buy', ticker: 'AAPL', shares: 10, price: '100.00', date: TODAY },
      { side: 'sell', ticker: 'AAPL', shares: 10, price: '103.00', date: TODAY },
    ]
    const out = await ingestMrCapture(runId, PNG, { ok: true, fills }, { ...deps, call: { id: 1, positionOf: (x) => fills.indexOf(x) } }) as { pending: PendingFillRow[] }
    await confirmMrPendingFill(out.pending[0]!.id, null, deps)
    await f.repos.orderRepo.insertMany([
      { runId, tradeDate: TODAY, kind: 'sell_loc', bucketIdx: 0, limitPrice: parseUsd('103.00'), shares: 10, status: 'open' },
      { runId, tradeDate: TODAY, kind: 'stop_sell', bucketIdx: 0, limitPrice: parseUsd('97.00'), shares: 10, status: 'open' },
    ])
    return { f, records, deps, notified, sellId: out.pending[1]!.id }
  }

  test('the sibling-cancel notification still fires, and both decisions are written', async () => {
    const { f, records, deps, notified, sellId } = await sellEmptyingBucket()
    await confirmMrPendingFill(sellId, null, deps, { keepImage: true })
    expect(f._stores.orders.map((o: any) => o.status)).toEqual(['filled', 'cancelled'])
    expect(notified).toEqual([f._stores.orders[1]!.id])
    expect(decisionsOf(records)).toHaveLength(2)
  })
})

describe('confirmMrPendingFill validation order', () => {
  test('a malformed override on an already handled row answers not-pending first', async () => {
    const { deps, ids } = await setup(1)
    await rejectMrPendingFill(ids[0]!, deps)
    await expect(confirmMrPendingFill(ids[0]!, { side: 'hold' as any }, deps)).rejects.toThrow('pending-not-found-or-not-pending')
    await expect(confirmMrPendingFill(ids[0]!, { feeCents: -1 }, deps)).rejects.toThrow('pending-not-found-or-not-pending')
  })
})
