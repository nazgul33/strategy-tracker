import { describe, test, expect } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { RawFill } from '@st/ingest'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { confirmAllVrPending, editVrPending, previewVrConfirmAll } from '../src/domain/vr/pending'
import { fakeRepos } from './booking-fakes'
import { makeFakes } from './http-fakes'

const D = '2026-11-09'
const TODAY = '2026-11-10'
const ID = { orderType: '매수/LOC', orderedShares: 4, orderTime: '09:31:05' }
const img = (n: number) => ({ base64: Buffer.from(`screenshot-${n}`).toString('base64'), mime: 'image/png' })
const fill = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: 'TQQQ', shares: 3, price: '44.39', date: D, orderPrice: '44.39', ...over })

async function setup() {
  const h = makeFakes()
  const b = fakeRepos()
  const repos = { ...h.repos, captureRepo: b.repos.captureRepo }
  const runId = await repos.vrRunRepo.create({ ticker: 'TQQQ', name: 'vr', costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
  const run = (await repos.vrRunRepo.get(runId))!
  const deps = { repos, today: TODAY }
  const take = (fills: RawFill[]) => ingestVrCapture(run, img(1), fills, deps)
  const rows = () => repos.vrPendingRepo.listForRun(runId, 'pending')
  const edit = (id: number, shares: number, price: string, over: Record<string, unknown> = {}) =>
    editVrPending(run, id, { side: 'buy', shares, price, fee: '', filledOn: D, ...over }, deps)
  const kinds = async () => (await rows()).map((r) => r.dupKind)
  const preview = () => previewVrConfirmAll(run, deps)
  const confirmAll = async () => {
    const p = await previewVrConfirmAll(run, deps)
    return confirmAllVrPending(run, deps, { rowIds: p.book.map((r) => r.id), replaceFillIds: p.replace.map((f) => f.id) })
  }
  return { h, run, deps, take, rows, edit, kinds, preview, confirmAll }
}

describe('an edit keeps a twin pair marked', () => {
  test('the reviewer scenario: editing the twin so it sorts first moves the twin mark to the old leader', async () => {
    const s = await setup()
    await s.take([fill(), fill({ shares: 4, price: '44.30' })])
    expect(await s.kinds()).toEqual([null, 'twin'])
    const [first, second] = await s.rows()
    await s.edit(second!.id, 2, '44.30', { orderPrice: '44.39' })
    expect(await s.kinds()).toEqual(['twin', null])
    expect((await s.rows()).find((r) => r.id === first!.id)).toMatchObject({ dupPrice: 443_000n, dupKind: 'twin', dupOn: D, dupShares: 2, dupOrderPrice: 443_900n })
  })

  test('an edit that leaves the leader leading changes nothing on the leader', async () => {
    const s = await setup()
    await s.take([fill(), fill({ shares: 4, price: '44.30' })])
    const [, second] = await s.rows()
    await s.edit(second!.id, 5, '44.30', { orderPrice: '44.39' })
    expect(await s.kinds()).toEqual([null, 'twin'])
  })

  test('editing the twin into an exact copy of the leader leaves exactly one twin mark, on the later row', async () => {
    const s = await setup()
    await s.take([fill(ID), fill({ shares: 4, price: '44.30', ...ID })])
    expect(await s.kinds()).toEqual([null, 'twin'])
    const [, second] = await s.rows()
    await s.edit(second!.id, 3, '44.39', { orderPrice: '44.39' })
    expect(await s.kinds()).toEqual([null, 'twin'])
    expect((await s.rows())[1]).toMatchObject({ dupPrice: 443_900n, dupKind: 'twin', dupShares: 3 })
  })

  test('editing the leader into an exact copy of the twin moves the twin mark to the other row', async () => {
    const s = await setup()
    await s.take([fill(ID), fill({ shares: 4, price: '44.30', ...ID })])
    const [first, second] = await s.rows()
    await s.edit(first!.id, 4, '44.30', { orderPrice: '44.39' })
    expect(await s.kinds()).toEqual([null, 'twin'])
    expect((await s.rows()).map((r) => r.id)).toEqual([first!.id, second!.id])
  })

  test('Confirm all books one of two exact copies an edit made and leaves the other waiting, counted', async () => {
    const s = await setup()
    await s.take([fill(ID), fill({ shares: 4, price: '44.30', ...ID })])
    const [first, second] = await s.rows()
    await s.edit(second!.id, 3, '44.39', { orderPrice: '44.39' })
    const p = await s.preview()
    expect(p.book.map((r) => r.id)).toEqual([first!.id])
    expect(p.skippedMarked).toBe(1)
    expect(await s.confirmAll()).toMatchObject({ confirmed: 1, skippedMarked: 1 })
    expect(s.h.vr.fills.map((f) => f.shares)).toEqual([3])
    expect((await s.rows()).map((r) => r.id)).toEqual([second!.id])
  })

  test('of two exact copies the row with the lowest fee read is the one booked', async () => {
    const s = await setup()
    await s.take([fill(ID), fill({ shares: 4, price: '44.30', ...ID })])
    const [first, second] = await s.rows()
    await s.edit(first!.id, 3, '44.39', { orderPrice: '44.39', fee: '1.00' })
    await s.edit(second!.id, 3, '44.39', { orderPrice: '44.39', fee: '0.50' })
    expect((await s.preview()).book.map((r) => r.id)).toEqual([second!.id])
  })

  test('rows without a full identity that are equal keep booking both', async () => {
    const s = await setup()
    await s.take([fill(), fill({ shares: 4, price: '44.30' })])
    const [, second] = await s.rows()
    await s.edit(second!.id, 3, '44.39', { orderPrice: '44.39' })
    expect(await s.confirmAll()).toMatchObject({ confirmed: 2, skippedMarked: 0 })
    expect(s.h.vr.fills.map((f) => f.shares)).toEqual([3, 3])
  })

  test('a market order copy (order price none) is a copy too', async () => {
    const s = await setup()
    await s.take([fill({ orderPrice: '0', ...ID }), fill({ orderPrice: '0', shares: 4, price: '44.30', ...ID })])
    const [, second] = await s.rows()
    await s.edit(second!.id, 3, '44.39', { orderPrice: '0' })
    expect(await s.confirmAll()).toMatchObject({ confirmed: 1, skippedMarked: 1 })
  })

  test('a leader edited to another day leaves its old group: the twin keeps no stale mark', async () => {
    const s = await setup()
    await s.take([fill(), fill({ shares: 4, price: '44.30' })])
    const [first, second] = await s.rows()
    await s.edit(first!.id, 3, '44.39', { orderPrice: '44.39', filledOn: '2026-11-06' })
    const after = await s.rows()
    expect(after.find((r) => r.id === second!.id)).toMatchObject({ dupPrice: null, dupKind: null })
  })

  test('rows of another screenshot or another day and side are not rewritten', async () => {
    const s = await setup()
    await s.take([fill(), fill({ shares: 4, price: '44.30' })])
    const other = await s.deps.repos.vrPendingRepo.insertMany([{ runId: s.run.id, captureId: 99, side: 'buy', shares: 1, price: 400_000n, fee: null, filledOn: D, dateRead: true, dupPrice: 1n, dupKind: 'booked', dupOn: D, dupShares: 1, dupOrderPrice: null, orderPrice: null }])
    const [, second] = await s.rows()
    await s.edit(second!.id, 2, '44.30', { orderPrice: '44.39' })
    expect(await s.deps.repos.vrPendingRepo.get(s.run.id, other[0]!)).toMatchObject({ dupPrice: 1n, dupKind: 'booked' })
  })
})
