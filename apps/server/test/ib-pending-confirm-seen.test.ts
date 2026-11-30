import { describe, test, expect } from 'bun:test'
import { confirmIbPending, listIbPending, parseSeen, type IbSeen } from '../src/domain/ib/pending'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS } from './ib-assumed-fixture'
import { codeOf, confirmSetup, type ConfirmSetup } from './ib-pending-confirm-fixture'

/** 100 shares booked; 12-07's close of $30.00 fills the main and the average buy of 12. */
async function bothBuys(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 300_000n)
  return t
}
/** What the page shows of the row: the same fields the list answers. */
const seenOf = async (t: ConfirmSetup, id: number): Promise<IbSeen> => {
  const r = (await listIbPending(t.run, t.deps)).find((x) => x.id === id)!
  return { label: r.label, kind: r.order?.kind ?? null, marked: r.dupPrice !== null }
}
const fills = (t: ConfirmSetup) => t.f.repos.ibFillRepo.listForRun(t.runId)

describe('a confirm with `seen`', () => {
  test('books the row when it reads as the page showed it, and when no `seen` is given', async () => {
    const t = await bothBuys()
    const a = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const b = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    await confirmIbPending(t.run, a, t.deps, await seenOf(t, a))
    await confirmIbPending(t.run, b, t.deps)
    expect(await fills(t)).toHaveLength(3)
  })

  test('a day booked as assumed after the page was read: the stale confirm is refused and nothing is booked', async () => {
    const t = await bothBuys()
    const id = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const seen = await seenOf(t, id)
    expect(seen).toEqual({ label: 'as-expected', kind: 'main', marked: false })
    await settleAsAssumed(t.run, A_DAY, t.deps)
    expect(await t.shares()).toBe(124)
    const before = await t.snapshot()
    expect(await codeOf(confirmIbPending(t.run, id, t.deps, seen))).toBe('ib-pending-changed')
    expect(await t.snapshot()).toEqual(before)
    expect(await t.shares()).toBe(124)
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('pending')
    // The row now reads already booked, and a confirm that saw that goes through.
    const now = await seenOf(t, id)
    expect(now).toMatchObject({ label: 'already-booked', marked: true })
  })

  test('each of the three fields differing alone is refused', async () => {
    const t = await bothBuys()
    const id = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const seen = await seenOf(t, id)
    const before = await t.snapshot()
    for (const wrong of [{ ...seen, label: 'differs' }, { ...seen, kind: 'average' }, { ...seen, kind: null }, { ...seen, marked: true }] as IbSeen[]) {
      expect(await codeOf(confirmIbPending(t.run, id, t.deps, wrong))).toBe('ib-pending-changed')
    }
    expect(await t.snapshot()).toEqual(before)
  })

  test('a fill booked since marks the row: a page that saw it unmarked is refused, one that saw it marked books it', async () => {
    const t = await bothBuys()
    const id = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const seen = await seenOf(t, id)
    await t.fill('buy', 24, 299_000n, A_DAY)
    expect(await codeOf(confirmIbPending(t.run, id, t.deps, seen))).toBe('ib-pending-changed')
    await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('confirmed')
  })

  test('a row that matches no order has the kind null on both sides', async () => {
    const t = await bothBuys()
    const id = await t.pending({ shares: 5, price: 300_000n, filledOn: A_NEXT })
    expect(await seenOf(t, id)).toEqual({ label: 'no-orders', kind: null, marked: false })
    await confirmIbPending(t.run, id, t.deps, await seenOf(t, id))
    expect(await fills(t)).toHaveLength(2)
  })

  test('a row that is not waiting any more is ib-not-pending, before the page\'s view is compared', async () => {
    const t = await bothBuys()
    const id = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const seen = await seenOf(t, id)
    await confirmIbPending(t.run, id, t.deps)
    expect(await codeOf(confirmIbPending(t.run, id, t.deps, seen))).toBe('ib-not-pending')
  })
})

describe('parseSeen', () => {
  test('undefined without a seen; the shape is read', () => {
    expect(parseSeen(undefined)).toBeUndefined()
    expect(parseSeen({})).toBeUndefined()
    expect(parseSeen(null)).toBeUndefined()
    expect(parseSeen({ seen: { label: 'differs', kind: null, marked: false } })).toEqual({ label: 'differs', kind: null, marked: false })
    expect(parseSeen({ seen: { label: 'as-expected', kind: 'main', marked: true, extra: 1 } })).toEqual({ label: 'as-expected', kind: 'main', marked: true })
  })

  test('anything that is not an object of that shape is invalid-body', () => {
    const bad: unknown[] = [null, 'x', 5, [], {}, { label: 'as-expected' }, { label: 'nope', kind: null, marked: false }, { label: 'differs', kind: 5, marked: false },
      { label: 'differs', kind: null, marked: 'no' }, { label: 'differs', marked: false }]
    for (const seen of bad) {
      let kind: unknown
      try { parseSeen({ seen }) } catch (e) { kind = (e as { kind?: string }).kind }
      expect(kind).toBe('invalid-body')
    }
  })
})
