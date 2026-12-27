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
})
