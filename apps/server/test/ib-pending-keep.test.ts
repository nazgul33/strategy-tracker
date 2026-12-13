import { describe, test, expect } from 'bun:test'
import { feeCents } from '@st/core/money'
import { confirmIbPending, rejectIbPending, type IbSeen } from '../src/domain/ib/pending'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { isEditedRead } from '../src/domain/vision-records'
import type { NewIbPending } from '../src/domain/ib/repo-types'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS } from './ib-assumed-fixture'
import { codeOf, confirmSetup, seenOf, threeDays, type ConfirmSetup } from './ib-pending-confirm-fixture'

/** The decisions written so far, oldest first. */
const reviews = (t: ConfirmSetup) => [...t.f.records.decisions].sort((a, b) => a.id - b.id)
/** The read of a waiting row. */
const readOf = (t: ConfirmSetup, pendingId: number) => t.f.records.reads.find((r) => r.pendingStrategy === 'ib' && r.pendingId === pendingId)!
const status = async (t: ConfirmSetup, id: number) => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.status
const kept = (t: ConfirmSetup, captureId = 7) => t.f.repos.captureImageRepo.isKept(captureId)
/** The owner changes a waiting row, as the edit route does. */
const edit = (t: ConfirmSetup, id: number, over: { shares?: number; price?: bigint; fee?: number | null; filledOn?: string }) =>
  t.f.repos.ibPendingRepo.get(t.runId, id).then((r) => t.f.repos.ibPendingRepo.update(t.runId, id, {
    side: r!.side, shares: over.shares ?? r!.shares, price: over.price ?? r!.price, fee: over.fee === undefined ? r!.fee : over.fee, filledOn: over.filledOn ?? r!.filledOn, orderKind: r!.orderKind,
  }))

describe('a confirm that keeps the screenshot', () => {
  test('an edited row, the capture\'s only row: the image stays and the record has what was read next to what was booked', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await edit(t, id, { price: 310_000n })
    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id), true)
    expect(await kept(t)).toBe(true)
    expect(t.f.captureImages).toHaveLength(1)
    const read = readOf(t, id)
    expect(read).toMatchObject({ side: 'buy', shares: 12, price: 310_200n, filledOn: A_DAY, fee: null })
    expect(reviews(t)).toEqual([{
      id: expect.any(Number), decidedAt: expect.any(String), runId: t.runId, captureId: 7, readId: read.id, outcome: 'confirmed',
      final: { side: 'buy', shares: 12, price: 310_000n, filledOn: A_DAY, fee: feeCents(310_000n, 12, 700), orderPrice: 314_000n },
      feeOverridden: false,
    }])
    const d = reviews(t)[0]!
    expect(isEditedRead(read, d.final!, d.feeOverridden)).toBe(true)
    expect((await t.f.repos.ibFillRepo.get(t.runId, fillId))!.fee).toBe(d.final!.fee)
  })

  test('the booking is the same as without keeping', async () => {
    const a = await threeDays()
    const b = await threeDays()
    const ida = await a.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const idb = await b.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await confirmIbPending(a.run, ida, a.deps, await seenOf(a, ida), true)
    await confirmIbPending(b.run, idb, b.deps, await seenOf(b, idb))
    expect(a.f.ib.fills).toEqual(b.f.ib.fills)
    expect(await a.days()).toEqual(await b.days())
  })

  test('the fee the owner typed is frozen as overridden; an untouched row is not', async () => {
    const t = await threeDays()
    const typed = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const untouched = await t.pending({ shares: 5, price: 310_000n, filledOn: A_NEXT }, false)
    const read = await t.pending({ shares: 3, price: 320_000n, fee: 40, filledOn: A_NEXT }, false)
    await edit(t, typed, { fee: 55 })
    await confirmIbPending(t.run, typed, t.deps, await seenOf(t, typed), true)
    await confirmIbPending(t.run, untouched, t.deps, await seenOf(t, untouched), true)
    await confirmIbPending(t.run, read, t.deps, await seenOf(t, read), true)
    const edited = (id: number) => { const d = reviews(t).find((x) => x.readId === readOf(t, id).id)!; return isEditedRead(readOf(t, id), d.final!, d.feeOverridden) }
    expect(reviews(t).map((r) => [r.readId, r.final!.fee, r.feeOverridden])).toEqual([
      [readOf(t, typed).id, 55, true], [readOf(t, untouched).id, feeCents(310_000n, 5, 700), false], [readOf(t, read).id, 40, false],
    ])
    expect([edited(typed), edited(untouched), edited(read)]).toEqual([true, false, false])
  })

  test('a row with no read (from before reads were recorded): the keep is still raised, the confirm books, and no decision is written', async () => {
    const t = await threeDays()
    const row: NewIbPending = { runId: t.runId, captureId: 8, side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: A_DAY, dateRead: true, dupPrice: null, orderPrice: 314_000n }
    const [id] = await t.f.repos.ibPendingRepo.insertMany([row]) as [number]
    await t.f.repos.captureImageRepo.insertIgnore({ captureId: 8, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 })
    await confirmIbPending(t.run, id, t.deps, await seenOf(t, id), true)
    expect(await kept(t, 8)).toBe(true)
    expect(reviews(t)).toEqual([])
    expect(await status(t, id)).toBe('confirmed')
  })

  test('a row that arrived without a date and keeps its day: the read date is null and the row is not edited', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, dateRead: false })
    await confirmIbPending(t.run, id, t.deps, await seenOf(t, id), true)
    const read = readOf(t, id)
    expect(read.filledOn).toBeNull()
    expect(reviews(t)[0]).toMatchObject({ final: { filledOn: A_DAY } })
    expect(isEditedRead(read, reviews(t)[0]!.final!, reviews(t)[0]!.feeOverridden)).toBe(false)
  })
})

describe('a decision that keeps nothing', () => {
  test('the last row of a capture, confirmed without keeping: the image goes, and every decision of the capture stays', async () => {
    const t = await threeDays()
    const a = await t.pending({ shares: 5, price: 310_000n })
    const b = await t.pending({ shares: 3, price: 320_000n, filledOn: A_NEXT }, false)
    await rejectIbPending(t.run, a, t.deps)
    expect(reviews(t)).toHaveLength(1)
    expect(t.f.captureImages).toHaveLength(1)
    await confirmIbPending(t.run, b, t.deps, await seenOf(t, b))
    expect(t.f.captureImages).toHaveLength(0)
    expect(reviews(t).map((d) => d.outcome)).toEqual(['rejected', 'confirmed'])
    expect(t.f.records.reads).toHaveLength(2)
  })

  test('a reject with keep: the decision has no final values and the image stays', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, fee: 30 })
    await edit(t, id, { shares: 11 })
    await rejectIbPending(t.run, id, t.deps, true)
    expect(await kept(t)).toBe(true)
    expect(reviews(t)).toEqual([{
      id: expect.any(Number), decidedAt: expect.any(String), runId: t.runId, captureId: 7, readId: readOf(t, id).id, outcome: 'rejected', final: null, feeOverridden: false,
    }])
    // what was read, not what the owner edited it to
    expect(readOf(t, id)).toMatchObject({ shares: 12, price: 310_200n, fee: 30 })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('rejected')
    expect(t.f.ib.fills).toHaveLength(1)
  })

  test('a reject without keeping deletes the image and still writes the decision', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n })
    await rejectIbPending(t.run, id, t.deps)
    expect(t.f.captureImages).toHaveLength(0)
    expect(reviews(t).map((d) => d.outcome)).toEqual(['rejected'])
  })
})

describe('a refused confirm that asked to keep', () => {
  async function untouched(t: ConfirmSetup, id: number, run: () => Promise<unknown>, code: string) {
    const before = await t.snapshot()
    expect(await codeOf(run())).toEqual(code === 'db down' ? new Error('db down') : code)
    expect(await t.snapshot()).toEqual(before)
    expect(await kept(t)).toBe(false)
    expect(t.f.captureImages).toHaveLength(1)
    expect(reviews(t)).toEqual([])
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('pending')
  }

  test('ib-settle-first: the image is not kept, there is no decision and the row waits', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 215, price: 310_000n, filledOn: A_NEXT })
    await untouched(t, id, async () => confirmIbPending(t.run, id, t.deps, await seenOf(t, id), true), 'ib-settle-first')
  })

  test('ib-pending-changed: the image is not kept, there is no decision and the row waits', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const stale: IbSeen = { label: 'differs', kind: 'main', marked: false }
    await untouched(t, id, () => confirmIbPending(t.run, id, t.deps, stale, true), 'ib-pending-changed')
  })

  test('a fill that cannot be stored: the flip, the decision and the flag are all undone', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    t.f.repos.ibFillRepo.insert = async () => { throw new Error('db down') }
    await untouched(t, id, async () => confirmIbPending(t.run, id, t.deps, await seenOf(t, id), true), 'db down')
  })
})

describe('a capture decided over time', () => {
  test('confirm with keep, reject without, then "Confirm all" books the third: the image and all three decisions stay', async () => {
    const t = await bothBuys()
    const first = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const second = await t.pending({ side: 'sell', shares: 3, price: 315_000n, filledOn: A_NEXT }, false)
    const third = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    await edit(t, first, { price: 300_100n })
    await confirmIbPending(t.run, first, t.deps, await seenOf(t, first), true)
    await rejectIbPending(t.run, second, t.deps)
    expect(await kept(t)).toBe(true)
    expect(await confirmAllIbPending(t.run, t.deps)).toMatchObject({ confirmed: 1, refused: [] })
    expect(await status(t, third)).toBe('confirmed')
    expect(t.f.captureImages).toHaveLength(1)
    expect(reviews(t).map((r) => [r.readId, r.outcome])).toEqual([[readOf(t, first).id, 'confirmed'], [readOf(t, second).id, 'rejected'], [readOf(t, third).id, 'confirmed']])
    const confirmed = reviews(t).filter((d) => d.final !== null).map((d) => isEditedRead(t.f.records.reads.find((r) => r.id === d.readId)!, d.final!, d.feeOverridden))
    expect(confirmed).toEqual([true, false])
  })
})

/** 100 shares booked; 12-07's close of $30.00 fills the main and the average buy of 12, so both rows of a screenshot are as expected. */
async function bothBuys(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 300_000n)
  return t
}

describe('confirmAllIbPending', () => {
  test('writes a decision for each row it books and never keeps; the image goes after them when nothing else keeps it', async () => {
    const t = await bothBuys()
    const a = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const b = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    const deleteFor = t.f.repos.captureImageRepo.deleteFor
    const atDrop: number[] = []
    t.f.repos.captureImageRepo.deleteFor = async (id) => { atDrop.push(reviews(t).length); await deleteFor(id) }
    const res = await confirmAllIbPending(t.run, t.deps)
    expect(res.confirmed).toBe(2)
    expect(atDrop).toEqual([2])
    expect(t.f.captureImages).toHaveLength(0)
    expect(reviews(t).map((d) => d.outcome)).toEqual(['confirmed', 'confirmed'])
    expect([await status(t, a), await status(t, b)]).toEqual(['confirmed', 'confirmed'])
  })

  test('a day whose second fill cannot be stored writes no decision and flips no row', async () => {
    const t = await bothBuys()
    const a = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const b = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    const insert = t.f.repos.ibFillRepo.insert
    let n = 0
    t.f.repos.ibFillRepo.insert = async (f) => { if (++n === 2) throw new Error('db down'); return insert(f) }
    await expect(confirmAllIbPending(t.run, t.deps)).rejects.toThrow('db down')
    expect(reviews(t)).toEqual([])
    expect(t.f.ib.fills).toHaveLength(1)
    expect([await status(t, a), await status(t, b)]).toEqual(['pending', 'pending'])
    expect(t.f.captureImages).toHaveLength(1)
  })
})

describe('the keep flag is only raised', () => {
  test('a later decision without keep does not lower it, and the image is never deleted', async () => {
    const t = await threeDays()
    const a = await t.pending({ shares: 5, price: 310_000n })
    const b = await t.pending({ shares: 3, price: 320_000n, filledOn: A_NEXT }, false)
    await confirmIbPending(t.run, a, t.deps, await seenOf(t, a), true)
    await confirmIbPending(t.run, b, t.deps, await seenOf(t, b))
    expect(await kept(t)).toBe(true)
    expect(t.f.captureImages).toHaveLength(1)
  })
})

describe('a failure while the screenshot is dropped', () => {
  const quietly = async (fn: () => Promise<unknown>): Promise<string[]> => {
    const log = console.error
    const lines: string[] = []
    console.error = (...a: unknown[]) => { lines.push(a.map(String).join(' ')) }
    try { await fn() } finally { console.error = log }
    return lines
  }

  test('a failing read of the keep flag leaves the image; the decision stands and the failure is logged', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    t.f.repos.captureImageRepo.isKept = async () => { throw new Error('db down') }
    const lines = await quietly(async () => confirmIbPending(t.run, id, t.deps, await seenOf(t, id)))
    expect(await status(t, id)).toBe('confirmed')
    expect(t.f.captureImages).toHaveLength(1)
    expect(reviews(t)).toHaveLength(1)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('db down')
  })

  test('a failing delete of the image leaves it; the decision stands and the failure is logged', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n })
    t.f.repos.captureImageRepo.deleteFor = async () => { throw new Error('db down') }
    const lines = await quietly(() => rejectIbPending(t.run, id, t.deps))
    expect(await status(t, id)).toBe('rejected')
    expect(t.f.captureImages).toHaveLength(1)
    expect(reviews(t)).toHaveLength(1)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('db down')
  })
})
