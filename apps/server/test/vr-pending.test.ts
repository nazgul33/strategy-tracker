import { describe, test, expect } from 'bun:test'
import { feeCents } from '@st/core/money'
import { VrNotFoundError } from '../src/domain/vr/booking'
import { confirmAllVrPending, confirmVrPending, editVrPending, listVrRejected, rejectVrPending, restoreVrPending } from '../src/domain/vr/pending'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { newVrRun, seedCycle, seedFill } from './vr-http-fixture'
import { TODAY, code, setup } from './vr-pending-fixture'
import { NO_RECORD } from './decision-fakes'

describe('confirmVrPending', () => {
  test('books a capture fill with the computed fee, confirms the row and returns the fill id', async () => {
    const t = await setup()
    const pid = await t.seed({ orderPrice: 443_900n })
    const fillId = await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills).toHaveLength(1)
    expect(t.s.f.vr.fills[0]).toMatchObject({ id: fillId, runId: t.id, side: 'buy', shares: 10, price: 451_500n, filledOn: '2026-11-09', source: 'capture', fee: feeCents(451_500n, 10, 700), orderPrice: 443_900n })
    expect(await t.status(pid)).toBe('confirmed')
  })

  test('a confirmed row\'s fill keeps its identity', async () => {
    const t = await setup()
    const pid = await t.seed({ orderPrice: 443_900n, orderType: '매수/LOC', orderedShares: 10, orderTime: '09:31:05' })
    await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills[0]).toMatchObject({ orderPrice: 443_900n, orderType: '매수/LOC', orderedShares: 10, orderTime: '09:31:05' })
    await confirmVrPending(t.run, await t.seed({ captureId: 8 }), t.deps)
    expect(t.s.f.vr.fills[1]).toMatchObject({ orderType: null, orderedShares: null, orderTime: null })
  })

  test('a fee that was read is used as it is', async () => {
    const t = await setup()
    await confirmVrPending(t.run, await t.seed({ fee: 32 }), t.deps)
    expect(t.s.f.vr.fills.map((f) => [f.fee, f.orderPrice])).toEqual([[32, null]])
    await confirmVrPending(t.run, await t.seed({ fee: 0, captureId: 8 }), t.deps)
    expect(t.s.f.vr.fills[1]!.fee).toBe(0)
  })

  test('the image goes only when the last waiting row of the capture is decided', async () => {
    const t = await setup()
    const a = await t.seed()
    const b = await t.seed({ price: 443_900n }, false)
    await confirmVrPending(t.run, a, t.deps)
    expect(t.s.f.captureImages).toHaveLength(1)
    await confirmVrPending(t.run, b, t.deps)
    expect(t.s.f.captureImages).toHaveLength(0)
  })

  test('an unknown id, another run id and a decided row are refused', async () => {
    const t = await setup()
    expect(await code(confirmVrPending(t.run, 999, t.deps))).toBeInstanceOf(VrNotFoundError)
    const other = await newVrRun(t.s, { name: 'other' })
    const foreign = (await t.s.f.repos.vrPendingRepo.insertMany([{ runId: other, captureId: 9, side: 'buy', shares: 1, price: 1n, fee: 0, filledOn: TODAY, dateRead: true, dupPrice: null, orderPrice: null }]))[0]!
    expect(await code(confirmVrPending(t.run, foreign, t.deps))).toBeInstanceOf(VrNotFoundError)
    const pid = await t.seed()
    await confirmVrPending(t.run, pid, t.deps)
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('vr-not-pending')
    expect(t.s.f.vr.fills).toHaveLength(1)
  })

  test('a row dated after today is refused and stays waiting with its image; editing the date lets it confirm', async () => {
    const t = await setup()
    const pid = await t.seed({ filledOn: '2026-11-11' })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('fill-date-in-future')
    expect(await t.status(pid)).toBe('pending')
    expect(t.s.f.captureImages).toHaveLength(1)
    expect(t.s.f.vr.fills).toHaveLength(0)
    await editVrPending(t.run, pid, { side: 'buy', shares: 10, price: '45.15', filledOn: TODAY }, t.deps)
    const fillId = await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills).toMatchObject([{ id: fillId, filledOn: TODAY }])
  })

  test('a sell beyond the holding is refused with vr-negative-shares', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-01')
    const pid = await t.seed({ side: 'sell', shares: 11 })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('vr-negative-shares')
    expect(await t.status(pid)).toBe('pending')
    expect(t.s.f.vr.fills).toHaveLength(1)
  })

  test('an entry that would overflow the books is refused with vr-too-large', async () => {
    const t = await setup()
    const pid = await t.seed({ shares: 2_000_000_000, price: 500_000_000n, fee: 0 })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('vr-too-large')
    expect(await t.status(pid)).toBe('pending')
  })

  test('a computed fee beyond the INT range is refused with invalid-fee', async () => {
    const t = await setup()
    const pid = await t.seed({ shares: 2_000_000_000, price: 500_000_000n, fee: null })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('invalid-fee')
    expect(await t.status(pid)).toBe('pending')
    expect(t.s.f.vr.fills).toHaveLength(0)
  })
})

describe('confirmVrPending: the format checks of a typed fill', () => {
  test('a row with price 0 is refused with invalid-price and stays waiting with its image', async () => {
    const t = await setup()
    const pid = await t.seed({ price: 0n })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('invalid-price')
    expect(await t.status(pid)).toBe('pending')
    expect(t.s.f.captureImages).toHaveLength(1)
    expect(t.s.f.vr.fills).toHaveLength(0)
  })

  test('a row with 0 shares is refused with invalid-shares', async () => {
    const t = await setup()
    const pid = await t.seed({ shares: 0 })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('invalid-shares')
    expect(await t.status(pid)).toBe('pending')
  })

  test('the format codes come before the date and books codes', async () => {
    const t = await setup()
    const pid = await t.seed({ price: 0n, filledOn: '2026-11-11' })
    expect(await code(confirmVrPending(t.run, pid, t.deps))).toBe('invalid-price')
  })
})

describe('confirmVrPending: a failure after the commit', () => {
  test('a failing image step still answers with the fill id and leaves the row confirmed', async () => {
    const t = await setup()
    const pid = await t.seed()
    t.s.f.repos.vrPendingRepo.hasPendingForCapture = async () => { throw new Error('db down') }
    const log = console.error
    console.error = () => {}
    try {
      const fillId = await confirmVrPending(t.run, pid, t.deps)
      expect(t.s.f.vr.fills).toMatchObject([{ id: fillId }])
      expect(await t.status(pid)).toBe('confirmed')
    } finally { console.error = log }
  })

  test('the same for reject', async () => {
    const t = await setup()
    const pid = await t.seed()
    t.s.f.repos.vrPendingRepo.hasPendingForCapture = async () => { throw new Error('db down') }
    const log = console.error
    console.error = () => {}
    try {
      await rejectVrPending(t.run, pid, t.deps)
      expect(await t.status(pid)).toBe('rejected')
    } finally { console.error = log }
  })
})

describe('confirmVrPending: the single-confirm guard', () => {
  test('a confirm of a row seen unmarked that a fill booked since now marks is 409 vr-pending-changed and writes nothing', async () => {
    const t = await setup()
    const pid = await t.seed({ orderPrice: 443_900n })
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-09')
    expect(await code(confirmVrPending(t.run, pid, t.deps, { marked: false }))).toBe('vr-pending-changed')
    expect(await t.status(pid)).toBe('pending')
    expect(t.s.f.vr.fills).toHaveLength(1)
    expect(t.s.f.captureImages).toHaveLength(1)
  })

  test('a row seen marked that is marked still confirms; so does a confirm that sends no seen', async () => {
    const t = await setup()
    await seedFill(t.s, t.id, 'buy', 10, 451_500n, 0, '2026-11-09')
    const a = await t.seed()
    const b = await t.seed({ captureId: 8 }, false)
    await confirmVrPending(t.run, a, t.deps, { marked: true })
    await confirmVrPending(t.run, b, t.deps)
    expect(t.s.f.vr.fills).toHaveLength(3)
  })

  test('a row seen marked that is not marked any more is changed too', async () => {
    const t = await setup()
    const pid = await t.seed()
    expect(await code(confirmVrPending(t.run, pid, t.deps, { marked: true }))).toBe('vr-pending-changed')
    expect(await t.status(pid)).toBe('pending')
  })
})

describe('a run closed after the route read it', () => {
  test('edit and confirm read the run again under the lock: both answer run-closed and write nothing', async () => {
    const t = await setup()
    const pid = await t.seed()
    const stale = t.run
    await t.s.f.repos.vrRunRepo.updateStatus(t.id, 'closed')
    expect(stale.status).toBe('active')
    expect(await code(editVrPending(stale, pid, { side: 'buy', shares: 4, price: '44.39', filledOn: '2026-11-09' }, t.deps))).toBe('run-closed')
    expect(await code(confirmVrPending(stale, pid, t.deps))).toBe('run-closed')
    expect(await t.s.f.repos.vrPendingRepo.get(t.id, pid)).toMatchObject({ shares: 10, price: 451_500n, status: 'pending' })
    expect(t.s.f.vr.fills).toHaveLength(0)
  })
})

describe('a closed run', () => {
  test('refuses edit, confirm and Confirm all with run-closed; reject still works', async () => {
    const t = await setup()
    const a = await t.seed()
    const b = await t.seed({ price: 443_900n }, false)
    await t.s.f.repos.vrRunRepo.updateStatus(t.id, 'closed')
    const closed = (await t.s.f.repos.vrRunRepo.get(t.id))!
    expect(await code(editVrPending(closed, a, { side: 'buy', shares: 4, price: '44.39', filledOn: '2026-11-09' }, t.deps))).toBe('run-closed')
    expect(await code(confirmVrPending(closed, a, t.deps))).toBe('run-closed')
    expect(await code(confirmAllVrPending(closed, t.deps, { rowIds: [], replaceFillIds: [] }))).toBe('run-closed')
    expect(t.s.f.vr.fills).toHaveLength(0)
    expect(await t.status(a)).toBe('pending')
    await rejectVrPending(closed, b, t.deps)
    expect(await t.status(b)).toBe('rejected')
  })
})

describe('restoreVrPending and listVrRejected', () => {
  test('a rejected row is waiting again, its mark worked out again (a stored mark citing nothing now is gone) and is confirmed like any waiting row', async () => {
    const t = await setup()
    const pid = await t.seed({ dupPrice: 443_900n, orderPrice: 460_000n })
    await rejectVrPending(t.run, pid, t.deps)
    expect(await t.s.f.repos.vrPendingRepo.countPending(t.id)).toBe(0)
    await restoreVrPending(t.run, pid, t.deps)
    expect(await t.status(pid)).toBe('pending')
    expect(await t.s.f.repos.vrPendingRepo.get(t.id, pid)).toMatchObject({ dupPrice: null, dupKind: null, orderPrice: 460_000n })
    expect(await t.s.f.repos.vrPendingRepo.countPending(t.id)).toBe(1)
    await confirmVrPending(t.run, pid, t.deps)
    expect(t.s.f.vr.fills).toHaveLength(1)
  })

  test('a row that is waiting, confirmed, unknown or of another run is refused', async () => {
    const t = await setup()
    const waiting = await t.seed()
    const done = await t.seed({ captureId: 8 }, false)
    await confirmVrPending(t.run, done, t.deps)
    expect(await code(restoreVrPending(t.run, waiting, t.deps))).toBe('vr-not-rejected')
    expect(await code(restoreVrPending(t.run, done, t.deps))).toBe('vr-not-rejected')
    expect(await code(restoreVrPending(t.run, 999, t.deps))).toBeInstanceOf(VrNotFoundError)
    expect(await t.status(waiting)).toBe('pending')
    expect(await t.status(done)).toBe('confirmed')
    const other = await newVrRun(t.s, { name: 'other' })
    const [foreign] = await t.s.f.repos.vrPendingRepo.insertMany([{ runId: other, captureId: 9, side: 'buy', shares: 1, price: 1n, fee: 0, filledOn: TODAY, dateRead: true, dupPrice: null, orderPrice: null }])
    await t.s.f.repos.vrPendingRepo.reject(other, foreign!, NO_RECORD)
    expect(await code(restoreVrPending(t.run, foreign!, t.deps))).toBeInstanceOf(VrNotFoundError)
  })

  test('a closed run refuses it, also when the route read the run before the close', async () => {
    const t = await setup()
    const pid = await t.seed()
    await rejectVrPending(t.run, pid, t.deps)
    await t.s.f.repos.vrRunRepo.updateStatus(t.id, 'closed')
    const closed = (await t.s.f.repos.vrRunRepo.get(t.id))!
    expect(await code(restoreVrPending(closed, pid, t.deps))).toBe('run-closed')
    expect(await code(restoreVrPending(t.run, pid, t.deps))).toBe('run-closed')
    expect(await t.status(pid)).toBe('rejected')
  })

  test('the list holds the rejected rows of the current cycle, newest first; with no cycle the last 50', async () => {
    const t = await setup()
    const old = await t.seed({ filledOn: '2026-11-01', captureId: 1 }, false)
    const a = await t.seed({ filledOn: '2026-11-04', captureId: 2 }, false)
    const b = await t.seed({ filledOn: '2026-11-09', captureId: 3 }, false)
    const waiting = await t.seed({ filledOn: '2026-11-06', captureId: 4 }, false)
    for (const id of [old, a, b]) await rejectVrPending(t.run, id, t.deps)
    expect((await listVrRejected(t.run, t.deps)).map((r) => r.id)).toEqual([b, a, old])
    await seedCycle(t.s, t.id, { startDate: '2026-11-03' })
    // the fakes stamp every row 2026-11-15: all three were taken in after the start
    expect((await listVrRejected(t.run, t.deps)).map((r) => r.id)).toEqual([b, a, old])
    await seedCycle(t.s, t.id, { seq: 2, startDate: '2026-11-17', scheduledStart: '2026-11-17' })
    const late = await t.seed({ filledOn: '2026-11-18', captureId: 5 }, false)
    await rejectVrPending(t.run, late, t.deps)
    const list = await listVrRejected(t.run, t.deps)
    expect(list.map((r) => r.id)).toEqual([late])
    expect(list).not.toContainEqual(expect.objectContaining({ id: waiting }))
    expect(list[0]).toEqual({ id: late, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: '2026-11-18', dateRead: true, orderPrice: null, createdAt: expect.any(String) })
  })

  test('with no cycle the list stops at 50 rows', async () => {
    const t = await setup()
    for (let i = 0; i < 52; i++) await t.s.f.repos.vrPendingRepo.reject(t.id, await t.seed({ captureId: 100 + i }, false), NO_RECORD)
    const list = await listVrRejected(t.run, t.deps)
    expect(list).toHaveLength(50)
    expect(list[0]!.id).toBeGreaterThan(list[49]!.id)
  })
})
