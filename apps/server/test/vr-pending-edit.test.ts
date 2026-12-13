import { describe, test, expect } from 'bun:test'
import { VrNotFoundError } from '../src/domain/vr/booking'
import { confirmVrPending, editVrPending, listVrPending, rejectVrPending } from '../src/domain/vr/pending'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { code, setup } from './vr-pending-fixture'

describe('editVrPending', () => {
  const GOOD = { side: 'sell', shares: 4, price: '61.10', fee: '0.50', filledOn: '2026-11-08' }

  test('stores the typed values (USD strings) and keeps the order price; the mark is worked out again (none against no entry)', async () => {
    const t = await setup()
    const pid = await t.seed({ dupPrice: 443_900n, dupKind: 'booked', dupOn: '2026-11-09', dupShares: 3, dupOrderPrice: 443_900n, orderPrice: 443_900n })
    await editVrPending(t.run, pid, GOOD, t.deps)
    expect(await t.s.f.repos.vrPendingRepo.get(t.id, pid)).toMatchObject({ side: 'sell', shares: 4, price: 611_000n, fee: 50, filledOn: '2026-11-08', dupPrice: null, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null, dateRead: true, orderPrice: 443_900n, status: 'pending' })
  })

  test('an edit that sends filledOn marks the date read', async () => {
    const t = await setup()
    const pid = await t.seed({ dateRead: false })
    await editVrPending(t.run, pid, GOOD, t.deps)
    expect((await t.s.f.repos.vrPendingRepo.get(t.id, pid))!.dateRead).toBe(true)
  })

  test('an edit sets the order price; absent keeps it; 0 clears it; junk is invalid-order-price', async () => {
    const t = await setup()
    const pid = await t.seed({ orderPrice: 443_900n })
    const orderPrice = async () => (await t.s.f.repos.vrPendingRepo.get(t.id, pid))!.orderPrice
    await editVrPending(t.run, pid, { ...GOOD, orderPrice: '45.50' }, t.deps)
    expect(await orderPrice()).toBe(455_000n)
    await editVrPending(t.run, pid, GOOD, t.deps)
    expect(await orderPrice()).toBe(455_000n)
    for (const junk of ['abc', '-1', 'NaN', true]) {
      expect(await code(editVrPending(t.run, pid, { ...GOOD, orderPrice: junk }, t.deps))).toBe('invalid-order-price')
    }
    expect(await orderPrice()).toBe(455_000n)
    await editVrPending(t.run, pid, { ...GOOD, orderPrice: '0' }, t.deps)
    expect(await orderPrice()).toBeNull()
  })

  test('an empty, null or absent fee is stored as null', async () => {
    const t = await setup()
    const pid = await t.seed({ fee: 32 })
    for (const fee of ['', null, undefined]) {
      await editVrPending(t.run, pid, { ...GOOD, fee: '1.00' }, t.deps)
      expect((await t.s.f.repos.vrPendingRepo.get(t.id, pid))!.fee).toBe(100)
      await editVrPending(t.run, pid, { ...GOOD, fee }, t.deps)
      expect((await t.s.f.repos.vrPendingRepo.get(t.id, pid))!.fee).toBeNull()
    }
  })

  test('a date after today is accepted', async () => {
    const t = await setup()
    const pid = await t.seed()
    await editVrPending(t.run, pid, { ...GOOD, filledOn: '2026-11-20' }, t.deps)
    expect((await t.s.f.repos.vrPendingRepo.get(t.id, pid))!.filledOn).toBe('2026-11-20')
  })

  const bad: [string, Record<string, unknown>][] = [
    ['invalid-side', { side: 'hold' }], ['invalid-side', { side: undefined }],
    ['invalid-shares', { shares: 0 }], ['invalid-shares', { shares: 1.5 }], ['invalid-shares', { shares: '3' }], ['invalid-shares', { shares: 2_147_483_648 }],
    ['invalid-price', { price: '0' }], ['invalid-price', { price: 'abc' }], ['invalid-price', { price: '1.23456' }], ['invalid-price', { price: 45.15 }],
    ['invalid-fee', { fee: '-1' }], ['invalid-fee', { fee: 'x' }], ['invalid-fee', { fee: 1 }], ['invalid-fee', { fee: '21474836.48' }],
    ['invalid-date', { filledOn: '2026/11/01' }], ['invalid-date', { filledOn: '2026-13-45' }], ['invalid-date', { filledOn: undefined }],
  ]
  for (const [c, patch] of bad) {
    test(`${c} for ${JSON.stringify(patch)}`, async () => {
      const t = await setup()
      const pid = await t.seed()
      expect(await code(editVrPending(t.run, pid, { ...GOOD, ...patch }, t.deps))).toBe(c)
      expect(await t.s.f.repos.vrPendingRepo.get(t.id, pid)).toMatchObject({ side: 'buy', shares: 10, price: 451_500n })
    })
  }

  test('a decided row is vr-not-pending; an unknown id is not found even for a bad body', async () => {
    const t = await setup()
    const pid = await t.seed()
    await rejectVrPending(t.run, pid, t.deps)
    expect(await code(editVrPending(t.run, pid, GOOD, t.deps))).toBe('vr-not-pending')
    expect(await code(editVrPending(t.run, 999, { side: 'x' }, t.deps))).toBeInstanceOf(VrNotFoundError)
  })
})

describe('rejectVrPending', () => {
  test('marks the row rejected and drops the image with the last waiting row', async () => {
    const t = await setup()
    const a = await t.seed()
    const b = await t.seed({ price: 443_900n }, false)
    await rejectVrPending(t.run, a, t.deps)
    expect(await t.status(a)).toBe('rejected')
    expect(t.s.f.captureImages).toHaveLength(1)
    await rejectVrPending(t.run, b, t.deps)
    expect(t.s.f.captureImages).toHaveLength(0)
    expect(t.s.f.vr.fills).toHaveLength(0)
  })

  test('a decided row is vr-not-pending, an unknown id is not found', async () => {
    const t = await setup()
    const pid = await t.seed()
    await rejectVrPending(t.run, pid, t.deps)
    expect(await code(rejectVrPending(t.run, pid, t.deps))).toBe('vr-not-pending')
    expect(await code(rejectVrPending(t.run, 999, t.deps))).toBeInstanceOf(VrNotFoundError)
  })
})

describe('listVrPending', () => {
  test('waiting rows only, in date then id order, with the flags', async () => {
    const t = await setup()
    const late = await t.seed({ filledOn: '2026-11-11' })
    const early = await t.seed({ filledOn: '2026-11-02', captureId: 8 }, false)
    const done = await t.seed({ filledOn: '2026-11-01', captureId: 8 }, false)
    await rejectVrPending(t.run, done, t.deps)
    const rows = await listVrPending(t.run, t.deps)
    expect(rows.map((r) => r.id)).toEqual([early, late])
    expect(rows.map((r) => [r.dateAfterToday, r.hasImage])).toEqual([[false, false], [true, true]])
    expect(rows[0]).toEqual({ id: early, captureId: 8, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: '2026-11-02', dateRead: true, dupPrice: null, dupOf: null, orderPrice: null, dateAfterToday: false, hasImage: false, imageKept: false, edited: false, updatesFill: null, createdAt: expect.any(String) })
  })
})
