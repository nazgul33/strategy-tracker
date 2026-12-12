import { describe, test, expect } from 'bun:test'
import type { IbRepos, NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { decide, decideReject, manyOf } from './ib-review-fixture'

/** What a case needs of a repository pair: runs and captures it can hold rows for (a real database refuses a row of neither). */
export interface PendingRepoWorld {
  repos: Pick<IbRepos, 'ibPendingRepo' | 'ibFillRepo'>
  run(): Promise<number>
  capture(runId: number): Promise<number>
}

const row = (runId: number, captureId: number, over: Partial<NewIbPending> = {}): NewIbPending =>
  ({ runId, captureId, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null, ...over })
const fill = (runId: number, over: Partial<NewIbFill> = {}): NewIbFill =>
  ({ runId, side: 'buy', shares: 3, price: 451_500n, fee: 3, filledOn: '2026-11-03', source: 'capture', orderKind: null, orderPrice: null, ...over })
/** A fill the store refuses, as the INT column of its shares does. */
const unstorable = (runId: number): NewIbFill => fill(runId, { shares: 2 ** 31 })

/** The waiting-row repository's contract, written once for the in-memory fake and the real repository. `make` is called once a test. */
export function ibPendingRepoCases(name: string, make: () => Promise<PendingRepoWorld>): void {
  describe(name, () => {
    async function begin() {
      const w = await make()
      const run = await w.run()
      return { r: w.repos.ibPendingRepo, fills: w.repos.ibFillRepo, run, cap: await w.capture(run), newRun: w.run, newCapture: w.capture }
    }

    test('insertMany stores the rows and answers their ids in order', async () => {
      const { r, run, cap, newRun } = await begin()
      const other = await newRun()
      expect(await r.insertMany([])).toEqual([])
      const [a, b, c] = await r.insertMany([row(run, cap, { filledOn: '2026-11-09' }), row(run, cap, { fee: 7, dupPrice: 444_000n, orderPrice: 443_900n }), row(run, cap, { dateRead: false })]) as [number, number, number]
      expect(a).toBeLessThan(b)
      expect(b).toBeLessThan(c)
      expect(await r.get(run, b)).toMatchObject({
        id: b, runId: run, captureId: cap, side: 'buy', shares: 3, price: 451_500n, fee: 7, filledOn: '2026-11-03', dateRead: true, dupPrice: 444_000n, orderPrice: 443_900n, orderKind: null, status: 'pending',
      })
      expect(await r.get(run, c)).toMatchObject({ fee: null, dupPrice: null, dateRead: false, orderPrice: null })
      expect(await r.get(other, b)).toBeNull()
      expect(await r.listForRun(other)).toEqual([])
      expect(await r.countPending(other)).toBe(0)
    })

    test('insertMany rolls every row back when one cannot be stored', async () => {
      const { r, run, cap } = await begin()
      await expect(r.insertMany([row(run, cap), row(run, cap, { shares: 3 }), row(run, cap, { shares: 2 ** 31 })])).rejects.toThrow()
      expect(await r.listForRun(run)).toEqual([])
      expect(await r.hasAnyForCapture(cap)).toBe(false)
    })

    test('listForRun orders by day then id and filters by status', async () => {
      const { r, run, cap } = await begin()
      const [late, early1, early2] = await r.insertMany([row(run, cap, { filledOn: '2026-11-09' }), row(run, cap), row(run, cap)]) as [number, number, number]
      expect((await r.listForRun(run)).map((x) => x.id)).toEqual([early1, early2, late])
      expect(await r.reject(run, late, decideReject(run, late, cap))).toBe(true)
      expect((await r.listForRun(run, 'pending')).map((x) => x.id)).toEqual([early1, early2])
      expect((await r.listForRun(run, 'rejected')).map((x) => x.id)).toEqual([late])
      expect(await r.listForRun(run, 'confirmed')).toEqual([])
      expect(await r.listForRun(run)).toHaveLength(3)
    })

    test('update changes a pending row and refuses a confirmed or rejected one', async () => {
      const { r, run, cap, newRun } = await begin()
      const other = await newRun()
      const [id, toConfirm, toReject] = await r.insertMany([row(run, cap, { dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n }), row(run, cap), row(run, cap)]) as [number, number, number]
      const patch = { side: 'sell' as const, shares: 5, price: 462_500n, fee: 9, filledOn: '2026-11-04', orderKind: 'average' }
      expect(await r.update(run, id, patch)).toBe(true)
      const after = (await r.get(run, id))!
      expect(after).toMatchObject({ ...patch, dateRead: false, dupPrice: 400_000n, orderPrice: 400_000n, status: 'pending' })
      expect(await r.update(other, id, { ...patch, shares: 99 })).toBe(false)
      expect(await r.get(run, id)).toEqual(after)
      await r.confirm(run, toConfirm, fill(run), decide(run, toConfirm, cap))
      await r.reject(run, toReject, decideReject(run, toReject, cap))
      for (const decided of [toConfirm, toReject]) {
        const before = (await r.get(run, decided))!
        expect(await r.update(run, decided, { ...patch, shares: 99 })).toBe(false)
        expect(await r.get(run, decided)).toEqual(before)
      }
    })

    test('insertMany freezes what the intake wrote and update never touches it', async () => {
      const { r, run, cap } = await begin()
      const [id, undated] = await r.insertMany([row(run, cap, { fee: 7 }), row(run, cap, { dateRead: false, filledOn: '2026-11-05' })]) as [number, number]
      const frozen = { detectedSide: 'buy', detectedShares: 3, detectedPrice: 451_500n, detectedFee: 7, detectedFilledOn: '2026-11-03' }
      const fresh = (await r.get(run, id))!
      expect(fresh).toMatchObject(frozen)
      expect(typeof fresh.detectedAt).toBe('string')
      expect(await r.get(run, undated)).toMatchObject({ detectedFee: null, detectedFilledOn: '2026-11-05', dateRead: false })
      expect(await r.update(run, id, { side: 'sell', shares: 5, price: 462_500n, fee: null, filledOn: '2026-11-04', orderKind: null })).toBe(true)
      const after = (await r.get(run, id))!
      expect(after).toMatchObject({ side: 'sell', shares: 5, price: 462_500n, fee: null, filledOn: '2026-11-04', ...frozen })
      expect(after.detectedAt).toBe(fresh.detectedAt)
    })

    test('confirm flips the row and stores the fill in one transaction, and answers null for a row that is not pending', async () => {
      const { r, fills, run, cap, newRun } = await begin()
      const other = await newRun()
      const [id, id2, id3] = await r.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
      const fid = await r.confirm(run, id, fill(run, { orderKind: 'main', orderPrice: 443_900n }), decide(run, id, cap))
      expect(typeof fid).toBe('number')
      expect(await fills.get(run, fid!)).toMatchObject({ source: 'capture', shares: 3, price: 451_500n, fee: 3, orderKind: 'main', orderPrice: 443_900n })
      expect((await r.get(run, id))!.status).toBe('confirmed')
      expect(await r.confirm(run, id, fill(run), decide(run, id, cap))).toBeNull()
      expect(await r.reject(run, id3, decideReject(run, id3, cap))).toBe(true)
      expect(await r.confirm(run, id3, fill(run), decide(run, id3, cap))).toBeNull()
      expect(await r.confirm(other, id2, fill(other), decide(other, id2, cap))).toBeNull()
      expect(await fills.listForRun(run)).toHaveLength(1)
      expect(await fills.listForRun(other)).toEqual([])
      expect((await r.get(run, id2))!.status).toBe('pending')
    })

    test('two confirms started together on one pending row give one fill id and one null', async () => {
      const { r, fills, run, cap } = await begin()
      const [id] = await r.insertMany([row(run, cap)]) as [number]
      const results = await Promise.all([r.confirm(run, id, fill(run), decide(run, id, cap)), r.confirm(run, id, fill(run), decide(run, id, cap))])
      expect(results.filter((x) => x === null)).toHaveLength(1)
      expect(results.filter((x) => typeof x === 'number')).toHaveLength(1)
      expect(await fills.listForRun(run)).toHaveLength(1)
    })

    test('confirm rolls back when the fill cannot be stored', async () => {
      const { r, fills, run, cap } = await begin()
      const [id] = await r.insertMany([row(run, cap)]) as [number]
      await expect(r.confirm(run, id, unstorable(run), decide(run, id, cap))).rejects.toThrow()
      expect((await r.get(run, id))!.status).toBe('pending')
      expect(await fills.listForRun(run)).toEqual([])
    })

    test('confirm throws before writing for a fill of another run', async () => {
      const { r, fills, run, cap, newRun } = await begin()
      const other = await newRun()
      const [id] = await r.insertMany([row(run, cap)]) as [number]
      await expect(r.confirm(run, id, fill(other), decide(run, id, cap))).rejects.toThrow('fill.runId')
      expect((await r.get(run, id))!.status).toBe('pending')
      expect(await fills.listForRun(run)).toEqual([])
      expect(await fills.listForRun(other)).toEqual([])
    })

    test('confirmMany flips every row and stores every fill in the order given, in one transaction', async () => {
      const { r, fills, run, cap } = await begin()
      const [a, b, c] = await r.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
      expect(await r.confirmMany(run, [])).toEqual([])
      // Stored in the order given, not in the order of the row ids.
      const ids = await r.confirmMany(run, [manyOf(run, c, fill(run, { shares: 3, orderKind: 'main', orderPrice: 443_900n }), cap), manyOf(run, a, fill(run, { shares: 4, side: 'sell', orderKind: 'take-profit' }), cap)])
      expect(ids).toHaveLength(2)
      expect(ids![0]!).toBeLessThan(ids![1]!)
      expect(await fills.get(run, ids![0]!)).toMatchObject({ shares: 3, source: 'capture', orderKind: 'main', orderPrice: 443_900n })
      expect(await fills.get(run, ids![1]!)).toMatchObject({ shares: 4, side: 'sell', orderKind: 'take-profit' })
      expect([(await r.get(run, a))!.status, (await r.get(run, b))!.status, (await r.get(run, c))!.status]).toEqual(['confirmed', 'pending', 'confirmed'])
    })

    test('confirmMany answers null and writes nothing when one row is not waiting', async () => {
      const { r, fills, run, cap, newRun } = await begin()
      const other = await newRun()
      const [a, rejected, c] = await r.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
      await r.reject(run, rejected, decideReject(run, rejected, cap))
      expect(await r.confirmMany(run, [manyOf(run, a, fill(run), cap), manyOf(run, rejected, fill(run), cap), manyOf(run, c, fill(run), cap)])).toBeNull()
      expect(await fills.listForRun(run)).toEqual([])
      expect((await r.listForRun(run, 'pending')).map((x) => x.id)).toEqual([a, c])
      // A row of another run is not waiting for this one.
      expect(await r.confirmMany(other, [manyOf(other, a, fill(other), cap)])).toBeNull()
      expect((await r.get(run, a))!.status).toBe('pending')
    })

    test('confirmMany rolls every flip and fill back when one fill cannot be stored', async () => {
      const { r, fills, run, cap } = await begin()
      const [a, b] = await r.insertMany([row(run, cap), row(run, cap)]) as [number, number]
      await expect(r.confirmMany(run, [manyOf(run, a, fill(run), cap), manyOf(run, b, unstorable(run), cap)])).rejects.toThrow()
      expect((await r.listForRun(run, 'pending')).map((x) => x.id)).toEqual([a, b])
      expect(await fills.listForRun(run)).toEqual([])
    })

    test('confirmMany throws before writing for a fill of another run', async () => {
      const { r, fills, run, cap, newRun } = await begin()
      const other = await newRun()
      const [a] = await r.insertMany([row(run, cap)]) as [number]
      await expect(r.confirmMany(run, [manyOf(run, a, fill(run), cap), manyOf(run, a, fill(other), cap)])).rejects.toThrow('fill.runId')
      expect((await r.get(run, a))!.status).toBe('pending')
      expect(await fills.listForRun(run)).toEqual([])
    })

    test('reject only moves a pending row', async () => {
      const { r, run, cap, newRun } = await begin()
      const other = await newRun()
      const [a, b, c] = await r.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
      expect(await r.reject(other, a, decideReject(other, a, cap))).toBe(false)
      expect(await r.reject(run, a, decideReject(run, a, cap))).toBe(true)
      expect(await r.reject(run, a, decideReject(run, a, cap))).toBe(false)
      expect(await r.confirm(run, b, fill(run), decide(run, b, cap))).not.toBeNull()
      expect(await r.reject(run, b, decideReject(run, b, cap))).toBe(false)
      expect([(await r.get(run, a))!.status, (await r.get(run, b))!.status, (await r.get(run, c))!.status]).toEqual(['rejected', 'confirmed', 'pending'])
    })

    test('countPending counts the waiting rows of one run', async () => {
      const { r, run, cap, newRun, newCapture } = await begin()
      const other = await newRun()
      expect(await r.countPending(run)).toBe(0)
      const [a, b] = await r.insertMany([row(run, cap), row(run, cap), row(run, cap)]) as [number, number, number]
      await r.insertMany([row(other, await newCapture(other))])
      expect(await r.countPending(run)).toBe(3)
      await r.reject(run, a, decideReject(run, a, cap))
      await r.confirm(run, b, fill(run), decide(run, b, cap))
      expect(await r.countPending(run)).toBe(1)
      expect(await r.countPending(other)).toBe(1)
    })

    test('hasPendingForCapture and hasAnyForCapture follow the status of the rows', async () => {
      const { r, run, cap: none, newCapture } = await begin()
      const [pend, rej] = [await newCapture(run), await newCapture(run)]
      const [, rejected] = await r.insertMany([row(run, pend), row(run, rej)]) as [number, number]
      expect(await r.hasPendingForCapture(none)).toBe(false)
      expect(await r.hasAnyForCapture(none)).toBe(false)
      expect(await r.hasPendingForCapture(pend)).toBe(true)
      expect(await r.hasAnyForCapture(pend)).toBe(true)
      await r.reject(run, rejected, decideReject(run, rejected, rej))
      expect(await r.hasPendingForCapture(rej)).toBe(false)
      expect(await r.hasAnyForCapture(rej)).toBe(true)
    })
  })
}
