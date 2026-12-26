import { describe, test, expect } from 'bun:test'
import { emptyState } from '@st/core'
import { parseUsd } from '@st/core/money'
import { confirmMrPendingFill } from '../src/domain/mr/booking'
import { editMrPendingFill } from '../src/domain/mr/pending-edit'
import { isEditedRead } from '../src/domain/vision-records'
import { fakeRepos, silentNotifier } from './booking-fakes'
import { makeVisionRecordsFake } from './vision-records-fakes'
import { seedRead } from './read-seed'

const D = '2026-11-12'

async function setup() {
  const records = makeVisionRecordsFake()
  const f = fakeRepos(records)
  const deps = { repos: f.repos, today: D, notify: silentNotifier } // not annotated: `f.repos` keeps the row lookup `PendingEditDeps` asks for
  const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'ed', poolCents: 1_000_000, costPpm: 100, initialRunState: emptyState(10) })
  const pid = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 10, price: parseUsd('10.00'), fee: 7, filledOn: '2026-11-10', status: 'pending' })
  await seedRead(records.captureReadRepo, 'mr', pid, { side: 'buy', ticker: 'AAPL', shares: 10, price: parseUsd('10.00'), fee: 7, filledOn: '2026-11-10' })
  const row = () => f._stores.pending.find((p) => p.id === pid)!
  return { f, records, deps, runId, pid, row }
}

const edit = { side: 'sell', shares: 4, price: '12.3456', fee: '0.25', filledOn: '2026-11-11' }

describe('editMrPendingFill', () => {
  test('stores side, shares, price, fee and date on a waiting row', async () => {
    const { deps, pid, row } = await setup()
    await editMrPendingFill(pid, edit, deps)
    expect(row()).toMatchObject({ status: 'pending', side: 'sell', shares: 4, price: parseUsd('12.3456'), fee: 25, filledOn: '2026-11-11' })
  })

  test('an absent, null or empty fee is stored null', async () => {
    const { deps, pid, row } = await setup()
    for (const fee of [undefined, null, '']) {
      await editMrPendingFill(pid, { ...edit, fee: '1.00' }, deps)
      expect(row().fee).toBe(100)
      await editMrPendingFill(pid, { ...edit, fee }, deps)
      expect(row().fee).toBeNull()
    }
  })

  test('the read stays: edited and the decision\'s fee_overridden come from the row against its read', async () => {
    const { deps, records, pid, row } = await setup()
    const read = () => records.reads.find((r) => r.pendingId === pid)!
    const before = { ...read() }
    const against = () => isEditedRead(read(), { side: row().side, shares: row().shares, price: row().price, filledOn: row().filledOn, fee: row().fee, orderPrice: read().orderPrice }, row().fee !== read().fee)
    expect(against()).toBe(false)
    await editMrPendingFill(pid, { side: 'buy', shares: 10, price: '10.00', fee: '0.07', filledOn: '2026-11-10' }, deps)
    expect(against()).toBe(false)
    await editMrPendingFill(pid, { ...edit, side: 'buy', fee: '0.07' }, deps)
    expect(against()).toBe(true)
    expect(read()).toEqual(before)
    // a confirm with no overrides records fee_overridden from the stored fee against the read
    await editMrPendingFill(pid, { side: 'buy', shares: 10, price: '10.00', fee: '0.50', filledOn: '2026-11-10' }, deps)
    await confirmMrPendingFill(pid, null, deps)
    expect(records.decisions).toMatchObject([{ readId: before.id, outcome: 'confirmed', feeOverridden: true, final: { fee: 50, shares: 10 } }])
  })

  test('a confirm of an unedited row is not fee_overridden', async () => {
    const { deps, records, pid } = await setup()
    await confirmMrPendingFill(pid, null, deps)
    expect(records.decisions).toMatchObject([{ outcome: 'confirmed', feeOverridden: false }])
  })

  test('a confirm after an edit books the stored values', async () => {
    const { f, deps, runId, pid } = await setup()
    await editMrPendingFill(pid, { side: 'buy', shares: 6, price: '9.5000', fee: '', filledOn: '2026-11-11' }, deps)
    await confirmMrPendingFill(pid, null, deps)
    expect(f._stores.fills).toHaveLength(1)
    expect(f._stores.fills[0]).toMatchObject({ runId, side: 'buy', shares: 6, price: parseUsd('9.50'), filledOn: '2026-11-11', fee: 1 })
  })

  test('a row no longer waiting is not-pending; a closed run is run-closed; an unknown row is not-found', async () => {
    const { f, deps, runId, pid, row } = await setup()
    await expect(editMrPendingFill(pid + 99, edit, deps)).rejects.toMatchObject({ kind: 'not-found' })
    await f.repos.runRepo.updateStatus(runId, 'closed')
    await expect(editMrPendingFill(pid, edit, deps)).rejects.toMatchObject({ kind: 'run-closed' })
    expect(row()).toMatchObject({ side: 'buy', shares: 10 })
    await f.repos.runRepo.updateStatus(runId, 'active')
    await f.repos.pendingRepo.decide(pid, 'rejected')
    await expect(editMrPendingFill(pid, edit, deps)).rejects.toMatchObject({ kind: 'not-pending' })
    expect(row()).toMatchObject({ status: 'rejected', side: 'buy', shares: 10 })
  })

  test('the format codes, each leaving the row as it was', async () => {
    const { deps, pid, row } = await setup()
    const bad: Array<[string, Record<string, unknown>]> = [
      ['invalid-side', { side: 'hold' }], ['invalid-side', { side: undefined }],
      ['invalid-shares', { shares: 0 }], ['invalid-shares', { shares: 1.5 }], ['invalid-shares', { shares: '3' }], ['invalid-shares', { shares: 2 ** 31 }],
      ['invalid-price', { price: '0' }], ['invalid-price', { price: 'abc' }], ['invalid-price', { price: 12 }], ['invalid-price', { price: undefined }],
      ['invalid-fee', { fee: '-1' }], ['invalid-fee', { fee: 'x' }], ['invalid-fee', { fee: 3 }],
      ['invalid-date', { filledOn: '2026-13-01' }], ['invalid-date', { filledOn: undefined }], ['invalid-date', { filledOn: '1969-12-31' }],
    ]
    for (const [kind, over] of bad) {
      await expect(editMrPendingFill(pid, { ...edit, ...over }, deps)).rejects.toMatchObject({ kind })
    }
    expect(row()).toMatchObject({ side: 'buy', shares: 10, price: parseUsd('10.00'), fee: 7, filledOn: '2026-11-10' })
  })
})
