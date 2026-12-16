import { describe, expect, test } from 'bun:test'
import { isEditedRead } from '../src/domain/vision-records'
import { confirmIbPending, rejectIbPending } from '../src/domain/ib/pending'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS } from './ib-assumed-fixture'
import { L, pressTools } from './ib-confirm-checked-fixture'
import { confirmSetup, seenOf, threeDays, type ConfirmSetup } from './ib-pending-confirm-fixture'

/** The decisions written so far, oldest first. */
const reviews = (t: ConfirmSetup) => [...t.f.records.decisions].sort((a, b) => a.id - b.id)
const readOf = (t: ConfirmSetup, pendingId: number) => t.f.records.reads.find((r) => r.pendingStrategy === 'ib' && r.pendingId === pendingId)!

/** 100 shares booked; 12-07's close of $30.00 fills the main and the average buy of 12, so both rows of a screenshot are as expected. */
async function bothBuys(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 300_000n)
  return t
}

describe('the decisions and the screenshot of a press day', () => {
  test('a decision is written for each row booked, and the image goes after them when nothing else keeps it', async () => {
    const t = await bothBuys()
    const a = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const b = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    const p = pressTools(t)
    const deleteFor = t.f.repos.captureImageRepo.deleteFor
    const atDrop: number[] = []
    t.f.repos.captureImageRepo.deleteFor = async (id) => { atDrop.push(reviews(t).length); await deleteFor(id) }
    const res = await p.pressAll()
    expect(res.days[0]).toMatchObject({ status: 'done', booked: 2 })
    expect(atDrop).toEqual([2])
    expect(t.f.captureImages).toHaveLength(0)
    expect(reviews(t).map((d) => d.outcome)).toEqual(['confirmed', 'confirmed'])
    expect([await p.status(a), await p.status(b)]).toEqual(['confirmed', 'confirmed'])
  })

  test('a day whose second fill cannot be stored writes no decision and flips no row', async () => {
    const t = await bothBuys()
    const a = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const b = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    const p = pressTools(t)
    const body = await p.bodyOf(await p.allTicks())
    const insert = t.f.repos.ibFillRepo.insert
    let n = 0
    t.f.repos.ibFillRepo.insert = async (f) => { if (++n === 2) throw new Error('db down'); return insert(f) }
    await expect(p.pressBody(body)).rejects.toThrow('db down')
    expect(reviews(t)).toEqual([])
    expect(t.f.ib.fills).toHaveLength(1)
    expect([await p.status(a), await p.status(b)]).toEqual(['pending', 'pending'])
    expect(t.f.captureImages).toHaveLength(1)
  })

  test('confirm with keep, reject without, then the press books the third: the image and all three decisions stay', async () => {
    const t = await bothBuys()
    const first = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const second = await t.pending({ side: 'sell', shares: 3, price: 315_000n, filledOn: A_NEXT }, false)
    const third = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    await t.f.repos.ibPendingRepo.update(t.runId, first, { side: 'buy', shares: 12, price: 300_100n, fee: null, filledOn: A_DAY, orderKind: null })
    await confirmIbPending(t.run, first, t.deps, await seenOf(t, first), true)
    await rejectIbPending(t.run, second, t.deps)
    expect(await t.f.repos.captureImageRepo.isKept(7)).toBe(true)
    const p = pressTools(t)
    const res = await p.pressAll()
    expect(res.days.find((d) => d.day === A_DAY)).toMatchObject({ status: 'done', booked: 1 })
    expect(await p.status(third)).toBe('confirmed')
    expect(t.f.captureImages).toHaveLength(1)
    expect(reviews(t).map((r) => [r.readId, r.outcome])).toEqual([[readOf(t, first).id, 'confirmed'], [readOf(t, second).id, 'rejected'], [readOf(t, third).id, 'confirmed']])
    const confirmed = reviews(t).filter((d) => d.final !== null).map((d) => isEditedRead(t.f.records.reads.find((r) => r.id === d.readId)!, d.final!, d.feeOverridden))
    expect(confirmed).toEqual([true, false])
  })

  test('a keep tick leaves the image when the day books, and a press without it does not lower the flag', async () => {
    const t = await threeDays()
    const a = await t.pending({ shares: 5, price: 310_000n })
    const b = await t.pending({ shares: 3, price: 320_000n, filledOn: A_NEXT }, false)
    const p = pressTools(t)
    await p.press({ [A_DAY]: { take: [L(a)], keep: [L(a)] } })
    await p.press({ [A_NEXT]: { take: [L(b)] } })
    expect(await t.f.repos.captureImageRepo.isKept(7)).toBe(true)
    expect(t.f.captureImages).toHaveLength(1)
  })
})
