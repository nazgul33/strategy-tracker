import { describe, test, expect } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { ingestIbCapture } from '../src/domain/ib/capture'
import { listIbPending } from '../src/domain/ib/pending'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedSetup, order } from './ib-assumed-fixture'
import { fakeRepos } from './booking-fakes'
import { decideReject } from './ib-review-fixture'
import { nyNow } from './ny-now-fixture'

const TODAY = A_NEXT
const img = (n: number) => ({ base64: Buffer.from(`ib-screenshot-${n}`).toString('base64'), mime: 'image/png' })
const fill = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: A_TICKER, shares: 12, price: '31.02', date: A_DAY, ...over })
const ZERO = { 'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0 }
const counts = (waiting: number, dropped: number, possibleDuplicates = 0, labels: Partial<typeof ZERO> = {}) =>
  ({ waiting, dropped, possibleDuplicates, labels: { ...ZERO, ...labels } })

async function setup() {
  const s = await assumedSetup()
  const b = fakeRepos()
  const repos = { ...s.f.repos, captureRepo: b.repos.captureRepo }
  const run = (await repos.ibRunRepo.get(s.runId))!
  const rows = (status?: 'pending' | 'confirmed' | 'rejected') => repos.ibPendingRepo.listForRun(s.runId, status)
  const list = () => listIbPending(run, { repos, now: nyNow(TODAY, '10:00') })
  /** Every intake of this file is checked against the list: the reply counts exactly the new rows that the list shows as possible duplicates. */
  const take = async (image: ReturnType<typeof img>, fills: RawFill[]) => {
    const before = new Set((await rows('pending')).map((r) => r.id))
    const out = await ingestIbCapture(run, image, fills, { repos, today: TODAY })
    if (out !== 'duplicate') {
      const shown = (await list()).filter((r) => !before.has(r.id) && r.dupPrice !== null).length
      expect(out.possibleDuplicates).toBe(shown)
    }
    return out
  }
  const bookAssumed = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string, orderPrice: bigint) =>
    repos.ibFillRepo.insert({ runId: s.runId, side, shares, price, fee: 0, filledOn, source: 'assumed', orderKind: 'main', orderPrice })
  return { ...s, b, repos, run, take, rows, bookAssumed, list }
}

describe('ingestIbCapture', () => {
  test('takes the fills of the run\'s ticker in as waiting rows and books nothing', async () => {
    const s = await setup()
    const out = await s.take(img(1), [
      fill({ orderPrice: '31.40', fee: '0.32' }),
      fill({ side: 'sell', shares: 2, price: '36.20', date: undefined }),
    ])
    expect(out).toMatchObject({ waiting: 2, dropped: 0, possibleDuplicates: 0 })
    const rows = await s.rows('pending')
    expect(rows.map((r) => ({ side: r.side, shares: r.shares, price: r.price, fee: r.fee, filledOn: r.filledOn, dateRead: r.dateRead, orderPrice: r.orderPrice, dupPrice: r.dupPrice, runId: r.runId }))).toEqual([
      { side: 'buy', shares: 12, price: 310_200n, fee: 32, filledOn: A_DAY, dateRead: true, orderPrice: 314_000n, dupPrice: null, runId: s.runId },
      { side: 'sell', shares: 2, price: 362_000n, fee: null, filledOn: TODAY, dateRead: false, orderPrice: null, dupPrice: null, runId: s.runId },
    ])
    expect(await s.repos.ibFillRepo.listForRun(s.runId)).toHaveLength(0)
  })

  test('the same screenshot again is refused once it produced a row, also after that row was rejected', async () => {
    const s = await setup()
    await s.take(img(1), [fill()])
    expect(await s.take(img(1), [fill()])).toBe('duplicate')
    const first = (await s.rows('pending'))[0]!.id
    await s.repos.ibPendingRepo.reject(s.runId, first, decideReject(s.runId, first))
    expect(await s.take(img(1), [fill()])).toBe('duplicate')
    expect(await s.rows()).toHaveLength(1)
    expect(s.f.captureImages).toHaveLength(1)
  })

  test('a screenshot whose fills were all dropped is read again', async () => {
    const s = await setup()
    await s.bookAssumed('buy', 12, 310_200n, A_DAY, 314_000n)
    expect(await s.take(img(1), [fill({ orderPrice: '31.40' })])).toEqual(counts(0, 1))
    expect(await s.take(img(1), [fill({ orderPrice: '31.40' })])).toEqual(counts(0, 1))
    expect(s.b._stores.captures).toHaveLength(1)
    expect(await s.rows()).toHaveLength(0)
  })

  test('a fill booked with Filled as assumed is dropped: same side, day, shares, price and order price', async () => {
    const s = await setup()
    await s.bookAssumed('buy', 12, 310_200n, A_DAY, 314_000n)
    expect(await s.take(img(1), [fill({ orderPrice: '31.40' })])).toEqual(counts(0, 1))
  })

  test('the same fill at another price than the booked assumed one is kept and marked with the booked price', async () => {
    const s = await setup()
    await s.bookAssumed('buy', 12, 310_200n, A_DAY, 314_000n)
    const out = await s.take(img(1), [fill({ price: '31.03', orderPrice: '31.40' })])
    expect(out).toMatchObject({ waiting: 1, dropped: 0, possibleDuplicates: 1 })
    expect((await s.rows('pending'))[0]).toMatchObject({ price: 310_300n, dupPrice: 310_200n })
  })

  test('a kept, marked fill for an order that has a booked fill is counted as already booked', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    await s.bookAssumed('buy', 12, 310_200n, A_DAY, 314_000n)
    expect(await s.take(img(1), [fill({ price: '31.03', orderPrice: '31.40' })])).toEqual(counts(1, 0, 1, { 'already-booked': 1 }))
    expect((await s.rows('pending'))[0]).toMatchObject({ price: 310_300n, dupPrice: 310_200n })
  })

  test('a fill equal to a typed fill (no order price) is dropped', async () => {
    const s = await setup()
    await s.fill('buy', 12, 310_200n, A_DAY, 'main')
    expect(await s.take(img(1), [fill({ orderPrice: '31.40' })])).toEqual(counts(0, 1))
  })

  test('a fill equal to a waiting row, and to a rejected row, is dropped', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ orderPrice: '31.40' }), fill({ shares: 5, price: '30.50', orderPrice: '30.55' })])
    expect(await s.take(img(2), [fill({ orderPrice: '31.40' })])).toEqual(counts(0, 1))
    const rejected = (await s.rows('pending')).find((r) => r.shares === 5)!
    await s.repos.ibPendingRepo.reject(s.runId, rejected.id, decideReject(s.runId, rejected.id))
    expect(await s.take(img(3), [fill({ shares: 5, price: '30.50', orderPrice: '30.55' })])).toEqual(counts(0, 1))
    expect(await s.rows()).toHaveLength(2)
  })

  test('a fill with no date gets the day the screenshot arrived and is not read; a date after today is kept', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ date: undefined }), fill({ shares: 3, date: '2026-12-10' })])
    const rows = await s.rows('pending')
    expect(rows.find((r) => r.shares === 12)).toMatchObject({ filledOn: TODAY, dateRead: false })
    expect(rows.find((r) => r.shares === 3)).toMatchObject({ filledOn: '2026-12-10', dateRead: true })
  })

  test('the screenshot is stored when a row was created, and not when every fill was dropped', async () => {
    const s = await setup()
    await s.bookAssumed('buy', 12, 310_200n, A_DAY, 314_000n)
    await s.take(img(1), [fill({ orderPrice: '31.40' })])
    expect(s.f.captureImages).toHaveLength(0)
    await s.take(img(2), [fill({ shares: 5 })])
    expect(s.f.captureImages).toHaveLength(1)
    expect(s.f.captureImages[0]!.captureId).toBe((await s.rows('pending'))[0]!.captureId)
  })

  test('the outcome counts the new rows by label', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    const out = await s.take(img(1), [
      fill({ orderPrice: '31.40' }),
      fill({ shares: 5, price: '30.80', orderPrice: '30.80' }),
      fill({ date: A_NEXT, orderPrice: '31.40' }),
    ])
    expect(out).toEqual(counts(3, 0, 0, { 'as-expected': 1, 'not-expected': 1, 'no-orders': 1 }))
  })

  test('a day with orders and no stored close counts as not checked, and no row means no label', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    expect(await s.take(img(1), [fill({ orderPrice: '31.40' })])).toEqual(counts(1, 0, 0, { 'not-checked': 1 }))
    expect(await s.take(img(2), [fill({ ticker: 'SOXL' })])).toEqual(counts(0, 0))
  })

  test('the labels count what the list will show: an older waiting row has taken the order the new row would match', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    expect(await s.take(img(1), [fill({ price: '31.00' })])).toEqual(counts(1, 0, 0, { 'as-expected': 1 }))
    expect(await s.take(img(2), [fill({ shares: 10, orderPrice: '31.40' })])).toEqual(counts(1, 0, 0, { 'not-expected': 1 }))
  })

  test('the labels count what the list will show: a new exact match takes the order an older row only differs on', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    expect(await s.take(img(1), [fill({ shares: 10, orderPrice: '31.40' })])).toEqual(counts(1, 0, 0, { differs: 1 }))
    expect(await s.take(img(2), [fill({ orderPrice: '31.40' })])).toEqual(counts(1, 0, 1, { 'as-expected': 1 }))
  })

  test('booked fills reach the matcher with their order price: another ladder row at the same close is kept unmarked', async () => {
    const s = await setup()
    const ladder = [314_000n, 312_000n, 310_000n, 308_000n]
    await s.sent(A_DAY, ladder.map((p) => order('buy', 'loc', 'ladder', p, 1)))
    await s.close(A_DAY, 310_200n, 318_000n)
    // As a confirmed screenshot row is booked: the kind of its order and the order price.
    for (const op of ladder.slice(0, 3)) await s.repos.ibFillRepo.insert({ runId: s.runId, side: 'buy', shares: 1, price: 310_200n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: 'ladder', orderPrice: op })
    expect(await s.take(img(1), [fill({ shares: 1, orderPrice: '30.80' })])).toEqual(counts(1, 0, 0, { differs: 1 }))
    expect((await s.rows('pending'))[0]).toMatchObject({ dupPrice: null, orderPrice: 308_000n })
    expect((await s.list())[0]).toMatchObject({ dupPrice: null })
  })

  for (const orderPrice of [undefined, '31.40']) {
    test(`two identical screenshot fills${orderPrice ? ' with an order price' : ''} against one booked fill that answers its order: one is dropped, the other is kept and shown as a possible duplicate`, async () => {
      const s = await setup()
      await s.sent(A_DAY, DAY_ORDERS)
      await s.close(A_DAY, 310_200n, 318_000n)
      await s.fill('buy', 12, 310_200n, A_DAY, 'main')
      const out = await s.take(img(1), [fill({ orderPrice }), fill({ orderPrice })])
      expect(out).toMatchObject({ waiting: 1, dropped: 1, possibleDuplicates: 1 })
      expect((await s.rows('pending'))[0]!.dupPrice).toBeNull()
      expect((await s.list()).map((r) => r.dupPrice)).toEqual([310_200n])
    })
  }

  test('a fill booked as assumed with an order price is dropped when the screenshot shows it with no order price', async () => {
    const s = await setup()
    await s.bookAssumed('buy', 12, 310_200n, A_DAY, 314_000n)
    expect(await s.take(img(1), [fill()])).toEqual(counts(0, 1))
    expect(await s.rows()).toHaveLength(0)
  })

  test('a failure of the days read writes nothing, and the same screenshot is then taken in', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    const real = s.repos.ibDayLogRepo.sentForDates
    s.repos.ibDayLogRepo.sentForDates = async () => { throw new Error('read failed') }
    await expect(s.take(img(1), [fill({ orderPrice: '31.40' })])).rejects.toThrow('read failed')
    expect(await s.rows()).toHaveLength(0)
    expect(s.f.captureImages).toHaveLength(0)
    s.repos.ibDayLogRepo.sentForDates = real
    expect(await s.take(img(1), [fill({ orderPrice: '31.40' })])).toEqual(counts(1, 0, 0, { 'as-expected': 1 }))
    expect(await s.rows('pending')).toHaveLength(1)
    expect(s.f.captureImages).toHaveLength(1)
  })

  test('a day booked as one typed total: both new rows count as possible duplicates, as the list shows them', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 300_000n, 318_000n)
    await s.fill('buy', 24, 300_000n, A_DAY)
    const out = await s.take(img(1), [
      fill({ price: '30.00', orderPrice: '31.40' }),
      fill({ price: '30.00', orderPrice: '30.55' }),
    ])
    expect(out).toEqual(counts(2, 0, 2, { 'as-expected': 2 }))
    expect((await s.rows('pending')).map((r) => r.dupPrice)).toEqual([null, null])
    expect((await s.list()).map((r) => [r.label, r.dupPrice])).toEqual([['as-expected', 300_000n], ['as-expected', 300_000n]])
  })

  test('a booked fill of the other side, or one that answers its order, adds no possible duplicate', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 300_000n, 318_000n)
    await s.fill('sell', 24, 331_000n, A_DAY)
    await s.fill('sell', 25, 331_000n, A_DAY, 'quarter')
    expect(await s.take(img(1), [fill({ price: '30.00', orderPrice: '31.40' })])).toEqual(counts(1, 0, 0, { 'as-expected': 1 }))
    expect((await s.list()).map((r) => r.dupPrice)).toEqual([null])
  })

  test('a row the matcher marked and a loose fill covers too counts once, next to a row that is not marked', async () => {
    const s = await setup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    await s.bookAssumed('buy', 12, 310_200n, A_DAY, 314_000n)
    await s.fill('buy', 24, 300_000n, A_DAY)
    const out = await s.take(img(1), [
      fill({ price: '31.03', orderPrice: '31.40' }),
      fill({ side: 'sell', shares: 2, price: '36.20' }),
    ])
    expect(out).toMatchObject({ waiting: 2, dropped: 0, possibleDuplicates: 1 })
    const rows = await s.rows('pending')
    expect(rows.map((r) => r.dupPrice)).toEqual([310_200n, null])
    expect((await s.list()).map((r) => r.dupPrice)).toEqual([310_200n, null])
  })

  test('fills of another ticker are left out', async () => {
    const s = await setup()
    expect(await s.take(img(1), [fill({ ticker: 'SOXL' }), fill({ price: '31.03' })])).toMatchObject({ waiting: 1, dropped: 0 })
    expect(await s.rows()).toHaveLength(1)
    expect(await s.take(img(2), [fill({ ticker: 'SOXL' })])).toEqual(counts(0, 0))
    expect(s.f.captureImages).toHaveLength(1)
  })
})
