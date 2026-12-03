import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import { ensureCycle } from '../src/domain/ib/cycles'
import { deleteIbFill } from '../src/domain/ib/booking'
import { rawOnPriceOn, rawReverseOn } from '../src/domain/ib/reverse-change'
import { loadIbDetail, updateIbSettings } from '../src/domain/ib/runs'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'

const AM = { today: '2026-12-08', time: '05:00' }
const base = (over: Partial<IbSettings> = {}): IbSettings => ({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ...over })

async function setup(reverseAboveTenths?: number) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-07'), ...(reverseAboveTenths === undefined ? {} : { reverseAboveTenths }) })
  for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const save = (s: IbSettings, from?: 'order-day' | 'next-day') => updateIbSettings(runId, s, 0, { repos: f.repos, now: AM }, from)
  const reverse = async (now = AM) => (await loadIbDetail(await run(), { repos: f.repos, now })).reverse
  return { f, runId, run, save, reverse }
}

describe('the run detail\'s reverse', () => {
  test('a default run: { aboveTenths: 190, isDefault: true, onPrice: false, pending: null }', async () => {
    const s = await setup()
    expect(await s.reverse()).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: null })
  })

  test('a run with 174: { aboveTenths: 174, isDefault: false, onPrice: false, pending: null }', async () => {
    const s = await setup(174)
    expect(await s.reverse()).toEqual({ aboveTenths: 174, isDefault: false, onPrice: false, pending: null })
  })

  test('a next-day change to 180: pending { from: "2026-12-09", aboveTenths: 180, isDefault: false }; today still 190 (default)', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'next-day')
    expect(await s.reverse()).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: '2026-12-09', aboveTenths: 180, isDefault: false, onPrice: false } })
  })

  test('a next-day change back to empty on a 174 run: pending { from: "2026-12-09", aboveTenths: 190, isDefault: true }', async () => {
    const s = await setup(174)
    await s.save(base({ reverseAboveTenths: null }), 'next-day')
    expect(await s.reverse()).toEqual({ aboveTenths: 174, isDefault: false, onPrice: false, pending: { from: '2026-12-09', aboveTenths: 190, isDefault: true, onPrice: false } })
  })

  test('a change of the order day itself applies and is no pending row', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'order-day')
    expect(await s.reverse()).toEqual({ aboveTenths: 180, isDefault: false, onPrice: false, pending: null })
  })

  test('the view carries onPrice and a pending onPrice', async () => {
    const s = await setup()
    await s.save(base({ reverseOnPrice: true }), 'next-day')
    expect(await s.reverse()).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: '2026-12-09', aboveTenths: 190, isDefault: true, onPrice: true } })
    await s.save(base({ reverseOnPrice: true }), 'order-day')
    expect(await s.reverse()).toEqual({ aboveTenths: 190, isDefault: true, onPrice: true, pending: null })
    expect(rawOnPriceOn(undefined, '2026-12-08')).toBe(false)
    const schedule = { openTenths: null, openOnPrice: true, changes: [{ from: '2026-12-10', tenths: null, onPrice: false }] }
    expect(rawOnPriceOn(schedule, '2026-12-09')).toBe(true)
    expect(rawOnPriceOn(schedule, '2026-12-10')).toBe(false)
  })

  test('rawReverseOn: undefined -> null; openTenths before the first change; the change of the day itself', () => {
    expect(rawReverseOn(undefined, '2026-12-08')).toBeNull()
    const schedule = { openTenths: 150, openOnPrice: false, changes: [{ from: '2026-12-10', tenths: 170, onPrice: false }, { from: '2026-12-12', tenths: null, onPrice: false }] }
    expect(rawReverseOn(schedule, '2026-12-09')).toBe(150)
    expect(rawReverseOn(schedule, '2026-12-10')).toBe(170)
    expect(rawReverseOn(schedule, '2026-12-11')).toBe(170)
    expect(rawReverseOn(schedule, '2026-12-12')).toBeNull()
    expect(rawReverseOn({ openTenths: null, openOnPrice: false, changes: [] }, '2026-12-08')).toBeNull()
  })

  test('a latest cycle that ended with no funds: the run\'s own value and no pending', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', 2_000_000_000n, '2026-12-07')
    await fill('sell', 1n, '2026-12-08')
    const now = { today: '2026-12-10', time: '05:00' }
    const read = async () => (await loadIbDetail((await f.repos.ibRunRepo.get(runId))!, { repos: f.repos, now }))
    expect((await read()).reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: null })
    await updateIbSettings(runId, base({ reverseAboveTenths: 174 }), 0, { repos: f.repos, now })
    f.ib.reverseChanges.push({ id: 1, runId, cycleId: f.ib.cycles[0]!.id, effectiveOn: '2026-12-20', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })
    const detail = await read()
    expect(detail.plan.blocked).toBe('no-funds')
    expect(detail.reverse).toEqual({ aboveTenths: 174, isDefault: false, onPrice: false, pending: null })
  })

  test('after a reopen (the sell that ended cycle 1 deleted), the moved row is pending: { from: "2026-12-10", aboveTenths: 180 }', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    const run = async () => (await f.repos.ibRunRepo.get(runId))!
    const fill = (side: 'buy' | 'sell', filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 175, price: 100_000n, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', '2026-12-07')
    const sellId = await fill('sell', '2026-12-08')
    for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
    const deps = { repos: f.repos, now: { today: '2026-12-09', time: '05:00' } }
    await ensureCycle(await run(), f.repos, '2026-12-09')
    expect(f.ib.cycles).toHaveLength(2)
    await updateIbSettings(runId, base({ reverseAboveTenths: 180 }), 0, deps, 'next-day')
    expect((await loadIbDetail(await run(), deps)).reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: '2026-12-10', aboveTenths: 180, isDefault: false, onPrice: false } })

    await deleteIbFill(await run(), sellId, deps)
    expect(f.ib.cycles).toHaveLength(1)
    expect((await loadIbDetail(await run(), deps)).reverse).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: '2026-12-10', aboveTenths: 180, isDefault: false, onPrice: false } })
  })
})
