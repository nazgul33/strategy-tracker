import { describe, test, expect } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import type { RawFill } from '@st/ingest'
import { entryIdentity, fillIdentity, storedFill, vrEntryOf } from '../src/domain/vr/capture-identity'
import { ingestVrCapture } from '../src/domain/vr/capture'
import { editVrPending, previewVrConfirmAll, restoreVrPending, rejectVrPending } from '../src/domain/vr/pending'
import type { VrPendingRow } from '../src/domain/vr/repo-types'
import { fakeRepos } from './booking-fakes'
import { makeFakes } from './http-fakes'

const D = '2026-11-09'
const TODAY = '2026-11-10'
const MKT = { orderType: '매수/시장가', orderedShares: 3, orderTime: '09:31:05' }
const img = (n: number) => ({ base64: Buffer.from(`screenshot-${n}`).toString('base64'), mime: 'image/png' })
const mk = (over: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker: 'TQQQ', shares: 3, price: '44.50', date: D, orderPrice: '0.0000', ...MKT, ...over })

async function setup() {
  const h = makeFakes()
  const b = fakeRepos()
  const repos = { ...h.repos, captureRepo: b.repos.captureRepo }
  const runId = await repos.vrRunRepo.create({ ticker: 'TQQQ', name: 'vr', costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
  const run = (await repos.vrRunRepo.get(runId))!
  const deps = { repos, today: TODAY }
  const take = (n: number, fills: RawFill[]) => ingestVrCapture(run, img(n), fills, deps)
  const rows = () => repos.vrPendingRepo.listForRun(runId, 'pending')
  const bookMarket = () => repos.vrFillRepo.insert({ runId, side: 'buy', shares: 3, price: 445_000n, fee: 0, filledOn: D, source: 'capture', ...MKT })
  const edit = (id: number, over: Record<string, unknown> = {}) => editVrPending(run, id, { side: 'buy', shares: 3, price: '44.50', fee: '', filledOn: D, ...over }, deps)
  return { repos, run, deps, take, rows, bookMarket, edit }
}

describe('an edit does not mark a second market order that intake kept', () => {
  test('the reviewer scenario: a booked market fill, another market order at the same price (another time), a fee edit', async () => {
    const s = await setup()
    await s.bookMarket()
    expect(await s.take(1, [mk({ orderTime: '11:00:00' })])).toEqual({ waiting: 1, dropped: 0, possibleDuplicates: 0 })
    const [row] = await s.rows()
    expect(row).toMatchObject({ dupPrice: null, dupKind: null, orderPrice: null })
    await s.edit(row!.id, { fee: '0.01' })
    expect((await s.rows())[0]).toMatchObject({ dupPrice: null, dupKind: null })
  })

  test('editing one of two such rows leaves both unmarked', async () => {
    const s = await setup()
    await s.bookMarket()
    await s.take(1, [mk({ orderTime: '11:00:00' }), mk({ orderTime: '11:30:00' })])
    const [a, b] = await s.rows()
    expect([a!.dupKind, b!.dupKind]).toEqual([null, null])
    await s.edit(b!.id, { fee: '0.01' })
    expect((await s.rows()).map((r) => r.dupKind)).toEqual([null, null])
  })

  test('the list works the same row out as unmarked too', async () => {
    const s = await setup()
    await s.bookMarket()
    await s.take(1, [mk({ orderTime: '11:00:00' })])
    const p = await previewVrConfirmAll(s.run, s.deps)
    expect(p.book.map((r) => r.id)).toHaveLength(1)
    expect(p.skippedMarked).toBe(0)
  })
})

describe('a stored row has one identity, as an entry and as a read fill', () => {
  const row = (over: Partial<VrPendingRow> = {}): VrPendingRow => ({
    id: 1, runId: 1, captureId: 1, status: 'pending', side: 'buy', shares: 3, price: 445_000n, fee: null, filledOn: D, dateRead: true, createdAt: '',
    dupPrice: null, dupKind: null, dupOn: null, dupShares: null, dupOrderPrice: null,
    orderPrice: null, orderType: '매수/시장가', orderedShares: 3, orderTime: '09:31:05', ...over,
  } as VrPendingRow)
  const rows: [string, VrPendingRow][] = [
    ['a market order (null order price)', row()],
    ['a stored zero order price', row({ orderPrice: 0n })],
    ['a limit order', row({ orderPrice: 443_900n, orderType: '매수/LOC' })],
    ['a sell', row({ side: 'sell', orderType: '매도/시장가' })],
    ['no order type', row({ orderType: null })],
    ['no ordered shares', row({ orderedShares: null })],
    ['no order time', row({ orderTime: null })],
    ['no order fields at all', row({ orderType: null, orderedShares: null, orderTime: null, orderPrice: 443_900n })],
  ]
  for (const [name, r] of rows) {
    test(`${name}: storedFill gives the entry's identity`, () => {
      const entry = entryIdentity(vrEntryOf('waiting')(r))
      expect(fillIdentity(storedFill(r))).toBe(entry)
    })
  }
  test('a market order row is identified, an incomplete one is not', () => {
    expect(fillIdentity(storedFill(row()))).not.toBeNull()
    expect(fillIdentity(storedFill(row({ orderTime: null })))).toBeNull()
  })
})

describe('a restore works the row\'s mark out again', () => {
  test('a restored row whose cited entry is gone loses its stored mark', async () => {
    const s = await setup()
    await s.take(1, [mk({ orderTime: '09:40:00', price: '44.50' })])
    const [first] = await s.rows()
    const gone = await s.repos.vrFillRepo.insert({ runId: s.run.id, side: 'buy', shares: 3, price: 445_000n, fee: 0, filledOn: D, source: 'manual' })
    // a stored mark citing the typed fill, as an intake against it would have stored
    await s.repos.vrPendingRepo.update(s.run.id, first!.id, { side: 'buy', shares: 3, price: 445_000n, fee: null, filledOn: D, dupPrice: 445_000n, dupKind: 'booked', dupOn: D, dupShares: 3, dupOrderPrice: null })
    await rejectVrPending(s.run, first!.id, s.deps)
    await s.repos.vrFillRepo.deleteById(s.run.id, gone)
    await restoreVrPending(s.run, first!.id, s.deps)
    expect((await s.rows())[0]).toMatchObject({ dupPrice: null, dupKind: null })
  })

  test('a restored row that still equals a booked fill stores that mark', async () => {
    const s = await setup()
    await s.take(1, [mk({ orderTime: '09:40:00' })])
    const [first] = await s.rows()
    await rejectVrPending(s.run, first!.id, s.deps)
    await s.repos.vrFillRepo.insert({ runId: s.run.id, side: 'buy', shares: 3, price: 445_000n, fee: 0, filledOn: D, source: 'manual' })
    await restoreVrPending(s.run, first!.id, s.deps)
    expect((await s.rows())[0]).toMatchObject({ dupPrice: 445_000n, dupKind: 'booked' })
  })
})
