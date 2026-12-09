import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import { updateIbSettings } from '../src/domain/ib/runs'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const AM = nyNow('2026-12-08', '05:00')
const base = (over: Partial<IbSettings> = {}): IbSettings => ({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ...over })

async function setup() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
  for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const save = (s: IbSettings, from?: 'order-day' | 'next-day') => updateIbSettings(runId, s, 0, { repos: f.repos, now: AM }, from)
  const rows = () => f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])
  return { f, runId, run, save, rows }
}

describe('updateIbSettings carries the price trigger in the change rows', () => {
  test('a box-only save writes the order day\'s row with the threshold that applies', async () => {
    const s = await setup()
    expect(await s.save(base({ reverseOnPrice: true }))).toEqual({ honoured: false, changeOn: '2026-12-08' })
    expect(s.rows()).toEqual([['2026-12-08', null, true]])
    expect(await s.run()).toMatchObject({ reverseOnPrice: true })
    expect((await s.run()).reverseAboveTenths ?? null).toBeNull()
  })

  test('a pending next-day threshold survives a box change made today', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 174 }), 'next-day')
    expect(s.rows()).toEqual([['2026-12-09', 174, false]])
    await s.save(base({ reverseOnPrice: true }), 'order-day')
    expect(s.rows()).toEqual([['2026-12-08', null, true], ['2026-12-09', 174, true]])
    expect(await s.run()).toMatchObject({ reverseAboveTenths: 174, reverseOnPrice: true })
  })

  test('a box ticked from the next day while a threshold change is pending that day: one row with both', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 174 }), 'next-day')
    await s.save(base({ reverseOnPrice: true }), 'next-day')
    expect(s.rows()).toEqual([['2026-12-09', 174, true]])
    expect(await s.run()).toMatchObject({ reverseAboveTenths: 174, reverseOnPrice: true })
  })

  test('a later row that becomes equal is dropped: a threshold-only save behaves as today', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 174 }), 'next-day')
    expect(s.rows()).toEqual([['2026-12-09', 174, false]])
    await s.save(base({ reverseAboveTenths: 174 }), 'order-day')
    expect(s.rows()).toEqual([['2026-12-08', 174, false]])
    expect(await s.run()).toMatchObject({ reverseAboveTenths: 174 })
  })

  test('a save that carries both keys overwrites both in later rows, which drop', async () => {
    const s = await setup()
    s.f.ib.reverseChanges.push(
      { id: 1, runId: s.runId, cycleId: s.f.ib.cycles[0]!.id, effectiveOn: '2026-12-09', reverseAboveTenths: 170, reverseOnPrice: false, createdAt: 'x' },
      { id: 2, runId: s.runId, cycleId: s.f.ib.cycles[0]!.id, effectiveOn: '2026-12-10', reverseAboveTenths: 175, reverseOnPrice: true, createdAt: 'x' },
    )
    await s.save(base({ reverseAboveTenths: 180, reverseOnPrice: true }), 'order-day')
    expect(s.rows()).toEqual([['2026-12-08', 180, true]])
    expect(await s.run()).toMatchObject({ reverseAboveTenths: 180, reverseOnPrice: true })
  })

  test('an order-day choice is honoured: { honoured: true, changeOn: "2026-12-08" }', async () => {
    const s = await setup()
    expect(await s.save(base({ reverseAboveTenths: 174 }), 'order-day')).toEqual({ honoured: true, changeOn: '2026-12-08' })
    expect(s.rows()).toEqual([['2026-12-08', 174, false]])
  })

  test('a box change on a cycle that ended with no funds writes only the run\'s value', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', 2_000_000_000n, '2026-12-07')
    await fill('sell', 1n, '2026-12-08')
    const now = nyNow('2026-12-10', '05:00')
    expect(await updateIbSettings(runId, base({ reverseOnPrice: true }), 0, { repos: f.repos, now })).toEqual({ honoured: false, changeOn: null })
    expect(f.ib.reverseChanges).toEqual([])
    expect(f.ib.cycles).toHaveLength(1)
    expect((await f.repos.ibRunRepo.get(runId))!.reverseOnPrice).toBe(true)
    expect((await f.repos.ibRunRepo.get(runId))!.reverseAboveTenths ?? null).toBeNull()
  })
})
