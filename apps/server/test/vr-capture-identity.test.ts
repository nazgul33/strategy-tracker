import { describe, test, expect } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { RawFill } from '@st/ingest'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { fakeRepos } from './booking-fakes'
import { makeFakes } from './http-fakes'
import { NO_RECORD } from './decision-fakes'
import { pressTools } from './vr-confirm-checked-fixture'

const TODAY = '2026-11-10'
const img = (n: number) => ({ base64: Buffer.from(`screenshot-${n}`).toString('base64'), mime: 'image/png' })
const fill = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: 'TQQQ', shares: 3, price: '44.39', date: '2026-11-09', ...over })

async function setup() {
  const h = makeFakes()
  const b = fakeRepos()
  const repos = { ...h.repos, captureRepo: b.repos.captureRepo }
  const runId = await repos.vrRunRepo.create({ ticker: 'TQQQ', name: 'vr', costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
  const run = (await repos.vrRunRepo.get(runId))!
  const deps = { repos, today: TODAY }
  const take = (image: ReturnType<typeof img>, fills: RawFill[]) => ingestVrCapture(run, image, fills, deps)
  const rows = (status?: 'pending' | 'confirmed' | 'rejected') => repos.vrPendingRepo.listForRun(runId, status)
  const book = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string) =>
    repos.vrFillRepo.insert({ runId, side, shares, price, fee: 0, filledOn, source: 'manual' })
  const shown = () => repos.vrCaptureShownRepo.listForRun(runId)
  return { h, b, repos, run, runId, deps, take, rows, book, shown, ...pressTools({ run, runId, repos, deps }) }
}

describe('ingestVrCapture: identity at intake', () => {
  const ID = { orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05' }
  const idf = (over: Partial<RawFill> = {}) => fill({ price: '44.39', orderPrice: '44.39', ...ID, ...over })
  const bookIdentified = (s: Awaited<ReturnType<typeof setup>>, shares = 3, price = 443_900n) =>
    s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares, price, fee: 0, filledOn: '2026-11-09', source: 'capture', orderPrice: 443_900n, ...ID })

  test('an identified fill equal in identity, shares and price to a booked fill is dropped and recorded as shown', async () => {
    const s = await setup()
    const fillId = await bookIdentified(s)
    expect(await s.take(img(1), [idf()])).toEqual({ waiting: 0, dropped: 1, possibleDuplicates: 0 })
    expect((await s.shown())).toEqual([{ captureId: s.b._stores.captures[0]!.id, runId: s.runId, filledOn: '2026-11-09', side: 'buy', fillId, pendingId: null, updates: false }])
  })

  test('the same identity with more executed shares is kept, marked, and recorded as updating the entry', async () => {
    const s = await setup()
    const fillId = await bookIdentified(s, 2, 443_000n)
    expect(await s.take(img(1), [idf()])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 1 })
    const [row] = await s.rows('pending')
    expect(row).toMatchObject({ shares: 3, price: 443_900n, dupPrice: 443_000n, orderType: '매수/LOC', orderedShares: 3, orderTime: '09:31:05', orderPrice: 443_900n })
    expect((await s.shown())).toMatchObject([{ fillId, pendingId: null, updates: true, filledOn: '2026-11-09', side: 'buy' }])
  })

  test('typed, then the same screenshot: the row is kept and marked citing the typed fill; the press clears it against the typed fill, which keeps its id and takes the order identity of the row', async () => {
    const s = await setup()
    const typed = await s.book('buy', 3, 443_900n, '2026-11-09')
    expect(await s.take(img(1), [idf()])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 1 })
    expect((await s.rows('pending'))[0]).toMatchObject({ dupPrice: 443_900n, ...ID, orderPrice: 443_900n })
    expect(await s.shown()).toEqual([])
    expect((await s.press({})).days).toMatchObject([{ status: 'done', booked: 0, deleted: 0, cleared: 1 }])
    expect(await s.waiting()).toEqual([])
    expect(s.h.vr.fills).toMatchObject([{ id: typed, shares: 3, source: 'manual', ...ID, orderPrice: 443_900n }])
  })

  test('typed fill of another rung at the same price (no order price): the screenshot rung is kept, not dropped', async () => {
    const s = await setup()
    await s.book('buy', 3, 420_000n, '2026-11-09')
    expect(await s.take(img(1), [idf({ price: '42.00', orderPrice: '43.66' })])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 1 })
  })

  test('two rows of one full identity, shares and price: one waits, the copy is counted as dropped and not shown; the press books one', async () => {
    const s = await setup()
    expect(await s.take(img(1), [idf(), idf()])).toEqual({ waiting: 1, dropped: 1, possibleDuplicates: 0 })
    expect(await s.shown()).toEqual([])
    expect((await s.pressAll()).days).toMatchObject([{ status: 'done', booked: 1, deleted: 0 }])
    expect(s.h.vr.fills.map((f) => f.shares)).toEqual([3])
  })

  test('a booked fill and two copies of its row: dropped twice, shown once', async () => {
    const s = await setup()
    const fillId = await bookIdentified(s)
    expect(await s.take(img(1), [idf(), idf()])).toEqual({ waiting: 0, dropped: 2, possibleDuplicates: 0 })
    expect(await s.shown()).toMatchObject([{ fillId, pendingId: null, updates: false }])
  })

  test('the near identity: the same order read with another order price waits marked citing the booked price', async () => {
    const s = await setup()
    await bookIdentified(s)
    expect(await s.take(img(1), [idf({ price: '43.60', orderPrice: '43.60' })])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 1 })
    expect((await s.rows('pending'))[0]).toMatchObject({ dupPrice: 443_900n })
    expect(await s.shown()).toEqual([])
  })

  describe('a market order', () => {
    const MKT = { orderType: '매수/시장가', orderedShares: 3, orderTime: '09:31:05' }
    const mk = (over: Partial<RawFill> = {}) => fill({ price: '44.50', orderPrice: '0.0000', ...MKT, ...over })
    const bookMarket = (s: Awaited<ReturnType<typeof setup>>) =>
      s.repos.vrFillRepo.insert({ runId: s.runId, side: 'buy', shares: 3, price: 445_000n, fee: 0, filledOn: '2026-11-09', source: 'capture', ...MKT })

    test('the same market order again is dropped and recorded as shown', async () => {
      const s = await setup()
      const fillId = await bookMarket(s)
      expect(await s.take(img(1), [mk()])).toEqual({ waiting: 0, dropped: 1, possibleDuplicates: 0 })
      expect(await s.shown()).toMatchObject([{ fillId, pendingId: null, updates: false }])
    })

    test('a read twice on the first screenshot, then the screenshot again of the confirmed row: dropped', async () => {
      const s = await setup()
      expect(await s.take(img(1), [mk()])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 0 })
      const [row] = await s.rows('pending')
      expect(row).toMatchObject({ orderPrice: null, ...MKT })
      expect(await s.take(img(2), [mk()])).toEqual({ waiting: 0, dropped: 1, possibleDuplicates: 0 })
      expect(await s.shown()).toMatchObject([{ pendingId: row!.id, updates: false }])
    })

    test('another market order at the same price (another time) is not dropped', async () => {
      const s = await setup()
      await bookMarket(s)
      expect(await s.take(img(1), [mk({ orderTime: '09:40:00' })])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 0 })
    })
  })

  test('two screenshots of the same rows: the second adds nothing', async () => {
    const s = await setup()
    const three = () => [idf({ orderTime: '09:31:05' }), idf({ orderTime: '09:32:00', price: '43.66', orderPrice: '43.66' }), idf({ orderTime: '09:33:00', price: '42.95', orderPrice: '42.95' })]
    expect(await s.take(img(1), three())).toEqual({ waiting: 3, dropped: 0, possibleDuplicates: 0 })
    expect((await s.shown())).toEqual([])
    expect(await s.take(img(2), three().reverse())).toEqual({ waiting: 0, dropped: 3, possibleDuplicates: 0 })
    const ids = (await s.rows('pending')).map((r) => r.id)
    expect(ids).toHaveLength(3)
    expect((await s.shown()).map((r) => r.pendingId).sort()).toEqual([...ids].sort())
    expect((await s.shown()).every((r) => r.fillId === null && !r.updates)).toBe(true)
  })

  test('a heuristic drop is recorded as shown', async () => {
    const s = await setup()
    await s.take(img(1), [fill({ orderPrice: '44.39' })])
    const [row] = await s.rows('pending')
    expect(await s.take(img(2), [fill({ orderPrice: '44.39' })])).toEqual({
      waiting: 0, dropped: 1, possibleDuplicates: 0,
      droppedFills: [{ side: 'buy', shares: 3, price: '44.39', date: '2026-11-09', orderPrice: '44.39', kind: 'waiting' }],
    })
    expect((await s.shown())).toMatchObject([{ pendingId: row!.id, fillId: null, updates: false, filledOn: '2026-11-09' }])
  })

  test('a screenshot read again that produced no row writes its shown records once', async () => {
    const s = await setup()
    await bookIdentified(s)
    await s.take(img(1), [idf()])
    await s.take(img(1), [idf()])
    expect((await s.shown())).toHaveLength(1)
  })

  test('a scrolled screenshot of another order with equal values: it waits marked and the booked fill is not shown', async () => {
    const s = await setup()
    await bookIdentified(s)
    expect(await s.take(img(1), [idf({ orderTime: '09:40:00' })])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 1 })
    expect((await s.rows('pending'))[0]).toMatchObject({ dupPrice: 443_900n, orderTime: '09:40:00' })
    expect(await s.shown()).toEqual([])
  })

  test('a screenshot of new rows leaves no shown record', async () => {
    const s = await setup()
    await s.take(img(1), [idf()])
    expect((await s.shown())).toEqual([])
  })

  test('a screenshot that shows a fill the owner typed after rejecting its first read: the press of the waiting row keeps the typed fill', async () => {
    const s = await setup()
    await s.take(img(1), [idf()])
    const [first] = await s.rows('pending')
    await s.repos.vrPendingRepo.reject(s.runId, first!.id, NO_RECORD)
    const typed = await s.book('buy', 3, 443_900n, '2026-11-09')
    expect(await s.take(img(2), [idf(), idf({ shares: 6, price: '43.00', orderPrice: '43.00', orderTime: '09:45:00' })])).toEqual({ waiting: 1, dropped: 1, possibleDuplicates: 0 })
    expect((await s.pressAll()).days).toMatchObject([{ status: 'done', booked: 1, deleted: 0 }])
    expect(s.h.vr.fills.map((f) => f.id)).toContain(typed)
    expect(s.h.vr.fills.map((f) => f.shares).sort()).toEqual([3, 6])
  })

  test('the same after a first read without a date: the typed fill stays and the undated row is cleared against it', async () => {
    const s = await setup()
    await s.take(img(1), [idf({ date: undefined })])
    const typed = await s.book('buy', 3, 443_900n, TODAY)
    expect(await s.take(img(2), [idf({ date: TODAY }), idf({ date: TODAY, shares: 6, price: '43.00', orderPrice: '43.00', orderTime: '09:45:00' })])).toEqual({ waiting: 1, dropped: 1, possibleDuplicates: 0 })
    const dated = (await s.waiting()).find((r) => r.dateRead)!
    expect((await s.press({ [`${TODAY}:buy`]: { take: [`L${dated.id}`] } })).days).toMatchObject([{ status: 'done', booked: 1, deleted: 0, cleared: 1 }])
    expect(await s.waiting()).toEqual([])
    expect(s.h.vr.fills.map((f) => f.id)).toContain(typed)
    expect(s.h.vr.fills.map((f) => f.shares).sort()).toEqual([3, 6])
  })

  test('an older view of an order (fewer shares executed) read after the newer one: the press books the newer one', async () => {
    const s = await setup()
    const ten = { ...ID, orderedShares: 10 }
    await s.take(img(1), [idf({ ...ten, shares: 10 })])
    const [newer] = await s.rows('pending')
    expect(await s.take(img(2), [idf({ ...ten, shares: 4, price: '44.30' })])).toEqual({ waiting: 0, dropped: 1, possibleDuplicates: 0 })
    expect((await s.shown())).toMatchObject([{ pendingId: newer!.id, fillId: null, updates: false }])
    expect((await s.pressAll()).days).toMatchObject([{ status: 'done', booked: 1, deleted: 0 }])
    expect(s.h.vr.fills.map((f) => f.shares)).toEqual([10])
  })
})
