import { describe, test, expect } from 'bun:test'
import { feeCents } from '@st/core/money'
import { ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import { addIbFill, bookIbFillLocked } from '../src/domain/ib/booking'
import { confirmIbPending } from '../src/domain/ib/pending'
import { withRunLock } from '../src/domain/run-lock'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS, assumedOf, order } from './ib-assumed-fixture'
import { codeOf, confirmSetup, seenOf, threeDays, WED } from './ib-pending-confirm-fixture'

describe('confirmIbPending', () => {
  test('books the row as a capture fill with the matched order\'s kind and the row\'s order price, and flips the row', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(fillId).toBeLessThan(ASSUMED_FILL_ID_BASE)
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toEqual({
      id: fillId, runId: t.runId, side: 'buy', shares: 12, price: 310_200n, fee: feeCents(310_200n, 12, 700), filledOn: A_DAY,
      source: 'capture', orderKind: 'main', orderPrice: 314_000n, dayPart: 'close', createdAt: expect.any(String),
    })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('confirmed')
    expect(await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')).toEqual([])
  })

  test('a row that differs from its order is booked with the kind of that order', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 10, price: 305_000n, orderPrice: 305_500n })
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ shares: 10, orderKind: 'average', orderPrice: 305_500n, source: 'capture' })
  })

  test('a row that matches no order is booked with no order kind', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 5, price: 310_000n })
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ shares: 5, orderKind: null, orderPrice: null, source: 'capture' })
  })

  test('the day\'s assumed fills stop counting once one of its rows is confirmed, and no mark is written', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 300_000n)
    await t.sent(A_NEXT, DAY_ORDERS)
    await t.close(A_NEXT, 320_000n)
    const day = assumedOf(await t.partsAt(WED)).days[0]!
    expect(day.fills.map((f) => [f.side, f.shares])).toEqual([['buy', 12], ['buy', 12]])
    expect(await t.shares()).toBe(124)
    // The screenshot shows one of the two buys: the day is settled by it, the other assumed buy is gone.
    const id = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await t.shares()).toBe(112)
    expect(await t.days()).toEqual([[A_NEXT, null]])
    expect(t.f.ib.settled).toEqual([])
  })

  test('a row matched to the take-profit order leaves the rest of the day assumed, and the take-profit is not counted twice', async () => {
    const t = await threeDays()
    await t.close(A_DAY, 310_200n, 365_000n)
    expect(assumedOf(await t.partsAt(WED)).days[0]!.rows.map((r) => [r.order.kind, r.outcome])).toEqual([
      ['main', 'filled'], ['average', 'not-filled'], ['quarter', 'not-filled'], ['take-profit', 'filled'],
    ])
    const id = await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ side: 'sell', orderKind: 'take-profit', orderPrice: 362_000n })
    const day = assumedOf(await t.partsAt(WED)).days[0]!
    expect([day.date, day.flag, day.fills.map((f) => [f.side, f.shares])]).toEqual([A_DAY, null, [['buy', 12]]])
    expect(day.rows.map((r) => [r.order.kind, r.outcome])).toEqual([['main', 'filled'], ['average', 'not-filled'], ['quarter', 'not-filled'], ['take-profit', 'booked']])
    expect(await t.shares()).toBe(100 + 12 - 75)
    expect(t.f.ib.settled).toEqual([])
  })

  test('an absent fee is worked out from the cycle\'s rate; a read fee is kept', async () => {
    const t = await threeDays()
    const noFee = await t.pending({ shares: 5, price: 310_000n })
    const read = await t.pending({ shares: 3, price: 320_000n, fee: 40, filledOn: A_NEXT }, false)
    const a = await confirmIbPending(t.run, noFee, t.deps, await seenOf(t, noFee))
    const b = await confirmIbPending(t.run, read, t.deps, await seenOf(t, read))
    expect((await t.f.repos.ibFillRepo.get(t.runId, a))!.fee).toBe(feeCents(310_000n, 5, 700))
    expect((await t.f.repos.ibFillRepo.get(t.runId, b))!.fee).toBe(40)
  })

  test('the screenshot is deleted with its last waiting row, and kept while another waits', async () => {
    const t = await threeDays()
    const a = await t.pending({ shares: 5, price: 310_000n })
    const b = await t.pending({ shares: 3, price: 320_000n, filledOn: A_NEXT }, false)
    await confirmIbPending(t.run, a, t.deps, await seenOf(t, a))
    expect(t.f.captureImages).toHaveLength(1)
    await confirmIbPending(t.run, b, t.deps, await seenOf(t, b))
    expect(t.f.captureImages).toHaveLength(0)
  })

  test('a failing image delete is logged and the confirm stands', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 5, price: 310_000n })
    t.f.repos.captureImageRepo.deleteFor = async () => { throw new Error('db down') }
    const log = console.error
    const lines: string[] = []
    console.error = (...a: unknown[]) => { lines.push(a.map(String).join(' ')) }
    try { await confirmIbPending(t.run, id, t.deps, await seenOf(t, id)) } finally { console.error = log }
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('confirmed')
    expect(t.f.ib.fills).toHaveLength(2)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('db down')
  })

  test('a confirm that ends a waiting cycle opens the next one', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await t.close(A_DAY, 345_000n, 350_000n)
    // Both sells are assumed filled: the cycle looks ended and waits for the day to be settled.
    const tp = await t.pending({ side: 'sell', shares: 7, price: 340_000n, orderPrice: 340_000n })
    const quarter = await t.pending({ side: 'sell', shares: 3, price: 345_000n, orderPrice: 310_000n }, false)
    await confirmIbPending(t.run, tp, t.deps, await seenOf(t, tp))
    expect(t.f.ib.cycles).toHaveLength(1)
    await confirmIbPending(t.run, quarter, t.deps, await seenOf(t, quarter), false, { acceptCycleEnd: true })
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('two confirms of one row at once book one fill', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 5, price: 310_000n })
    const seen = await seenOf(t, id)
    const results = await Promise.allSettled([confirmIbPending(t.run, id, t.deps, seen), confirmIbPending(t.run, id, t.deps, seen)])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(await codeOf(Promise.reject((results[1] as PromiseRejectedResult).reason))).toBe('ib-not-pending')
    expect(t.f.ib.fills).toHaveLength(2)
  })

  test('a second confirm of the same row answers ib-not-pending and books nothing', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 5, price: 310_000n })
    const seen = await seenOf(t, id)
    await confirmIbPending(t.run, id, t.deps, seen)
    const before = await t.snapshot()
    expect(await codeOf(confirmIbPending(t.run, id, t.deps, seen))).toBe('ib-not-pending')
    expect(await t.snapshot()).toEqual(before)
  })
})

describe('the core behind confirm', () => {
  test('addIbFill still stores a typed fill with source manual and no order price', async () => {
    const t = await threeDays()
    const id = await addIbFill(t.run, { side: 'buy', shares: 5, price: '31', fee: '0', filledOn: A_DAY, orderKind: 'main' }, t.deps)
    expect(await t.f.repos.ibFillRepo.get(t.runId, id)).toMatchObject({ source: 'manual', orderPrice: null, orderKind: 'main', shares: 5 })
  })

  test('a store that stores nothing answers null and writes nothing', async () => {
    const t = await threeDays()
    const before = await t.snapshot()
    const body = { side: 'buy', shares: 5, price: '31', fee: '0', filledOn: A_DAY }
    const res = await withRunLock(t.runId, () => bookIbFillLocked(t.run, body, { source: 'capture', orderPrice: null, store: async () => null }, t.deps))
    expect(res).toBeNull()
    expect(await t.snapshot()).toEqual(before)
  })
})
