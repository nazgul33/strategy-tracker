import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import { ensureCycle } from '../src/domain/ib/cycles'
import { IbNotFoundError } from '../src/domain/ib/entry'
import { loadIbDetail, updateIbSettings } from '../src/domain/ib/runs'
import { takeBackReverseChange } from '../src/domain/ib/reverse-take-back'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'

const AM = { today: '2026-12-08', time: '05:00' }
const PM = { today: '2026-12-08', time: '17:00' }
const base = (over: Partial<IbSettings> = {}): IbSettings => ({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ...over })

async function setup(reverseAboveTenths?: number) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-07'), ...(reverseAboveTenths === undefined ? {} : { reverseAboveTenths }) })
  for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const save = (s: IbSettings, from?: 'order-day' | 'next-day') => updateIbSettings(runId, s, 0, { repos: f.repos, now: AM }, from)
  const takeBack = async (date: string, now = AM) => takeBackReverseChange(await run(), date, { repos: f.repos, now })
  const rows = () => f.ib.reverseChanges.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths])
  const value = async () => (await run()).reverseAboveTenths ?? null
  const reverse = async (now = AM) => (await loadIbDetail(await run(), { repos: f.repos, now })).reverse
  const quiet = () => { expect(f.ib.logs).toEqual([]); expect(f.notifications).toEqual([]); expect(f.sent).toEqual([]) }
  return { f, runId, run, save, takeBack, rows, value, reverse, quiet, cycleId: f.ib.cycles[0]!.id }
}

const refused = async (p: Promise<unknown>) => {
  try { await p } catch (e) { return e }
  return null
}
const kind = (e: unknown) => (e as { kind?: string } | null)?.kind

describe('takeBackReverseChange', () => {
  test('a pending 180 on a default run: taken back, no row left, the run\'s value null, the detail reads (default) and no pending', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'next-day')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-09', 180]])
    expect(await s.value()).toBe(180)

    await s.takeBack('2026-12-09')
    expect(s.rows()).toEqual([])
    expect(await s.value()).toBeNull()
    expect(await s.reverse()).toEqual({ aboveTenths: 190, isDefault: true, onPrice: false, pending: null })
    s.quiet()
  })

  test('a pending 180 on a 174 run (a row of the order day 174 too): the next-day row goes, the run\'s value is 174', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 174 }), 'order-day')
    await s.save(base({ reverseAboveTenths: 180 }), 'next-day')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', 174], [s.cycleId, '2026-12-09', 180]])
    expect(await s.value()).toBe(180)

    await s.takeBack('2026-12-09')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', 174]])
    expect(await s.value()).toBe(174)
    expect(await s.reverse()).toEqual({ aboveTenths: 174, isDefault: false, onPrice: false, pending: null })
    s.quiet()
  })

  test('taking back a box change restores both run values', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 174 }), 'order-day')
    await s.save(base({ reverseOnPrice: true }), 'next-day')
    expect(s.f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])).toEqual([['2026-12-08', 174, false], ['2026-12-09', 174, true]])
    expect(await s.run()).toMatchObject({ reverseAboveTenths: 174, reverseOnPrice: true })
    expect(await s.reverse()).toMatchObject({ aboveTenths: 174, onPrice: false, pending: { from: '2026-12-09', aboveTenths: 174, onPrice: true } })

    await s.takeBack('2026-12-09')
    expect(s.f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])).toEqual([['2026-12-08', 174, false]])
    expect(await s.run()).toMatchObject({ reverseAboveTenths: 174 })
    expect((await s.run()).reverseOnPrice ?? false).toBe(false)
    expect(await s.reverse()).toMatchObject({ aboveTenths: 174, onPrice: false, pending: null })

    await s.save(base({ reverseOnPrice: true }), 'next-day')
    await s.takeBack('2026-12-09')
    expect(s.f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])).toEqual([['2026-12-08', 174, false]])
    s.quiet()
  })

  test('no row that day -> IbNotFoundError; a row of an earlier cycle -> IbNotFoundError', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'next-day')
    expect(await refused(s.takeBack('2026-12-10'))).toBeInstanceOf(IbNotFoundError)
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-09', 180]])

    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    const fill = (side: 'buy' | 'sell', filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 175, price: 100_000n, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', '2026-12-07')
    await fill('sell', '2026-12-08')
    for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
    const now = { today: '2026-12-09', time: '05:00' }
    await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, '2026-12-09')
    expect(f.ib.cycles).toHaveLength(2)
    f.ib.reverseChanges.push({ id: 1, runId, cycleId: f.ib.cycles[0]!.id, effectiveOn: '2026-12-15', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })
    expect(await refused(takeBackReverseChange((await f.repos.ibRunRepo.get(runId))!, '2026-12-15', { repos: f.repos, now }))).toBeInstanceOf(IbNotFoundError)
    expect(f.ib.reverseChanges).toHaveLength(1)
  })

  test('a row dated the order day, or before it -> ib-reverse-change-applies, nothing written', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'order-day')
    s.f.ib.reverseChanges.push({ id: 90, runId: s.runId, cycleId: s.cycleId, effectiveOn: '2026-12-07', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })
    const before = s.rows()
    expect(kind(await refused(s.takeBack('2026-12-08')))).toBe('ib-reverse-change-applies')
    expect(kind(await refused(s.takeBack('2026-12-07')))).toBe('ib-reverse-change-applies')
    expect(s.rows()).toEqual(before)
    expect(await s.value()).toBe(180)
    s.quiet()
  })

  test('after 16:00 a row dated the next trading day is the order day\'s -> ib-reverse-change-applies', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'next-day')
    expect(kind(await refused(s.takeBack('2026-12-09', PM)))).toBe('ib-reverse-change-applies')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-09', 180]])
    expect(await s.value()).toBe(180)
    await s.takeBack('2026-12-09', AM)
    expect(s.rows()).toEqual([])
  })

  test('a paused run: taken back', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'next-day')
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    await s.takeBack('2026-12-09')
    expect(s.rows()).toEqual([])
    expect(await s.value()).toBeNull()
    s.quiet()
  })

  test('a closed run with a pending row -> ib-run-closed (checked before every other check)', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 180 }), 'next-day')
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'closed', null)
    expect(kind(await refused(s.takeBack('2026-12-09')))).toBe('ib-run-closed')
    expect(kind(await refused(s.takeBack('2026-12-20')))).toBe('ib-run-closed')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-09', 180]])
    expect(await s.value()).toBe(180)
    // The run as read under the lock, not the caller's copy.
    const stale = { ...(await s.run()), status: 'active' as const }
    expect(kind(await refused(takeBackReverseChange(stale, '2026-12-09', { repos: s.f.repos, now: AM })))).toBe('ib-run-closed')
  })

  test('a latest cycle that ended with no funds -> ib-cycle-closed; one that waits to be settled: its row is taken back', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', 2_000_000_000n, '2026-12-07')
    await fill('sell', 1n, '2026-12-08')
    const ended = { repos: f.repos, now: { today: '2026-12-10', time: '05:00' } }
    f.ib.reverseChanges.push({ id: 1, runId, cycleId: f.ib.cycles[0]!.id, effectiveOn: '2026-12-20', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })
    expect(kind(await refused(takeBackReverseChange((await f.repos.ibRunRepo.get(runId))!, '2026-12-20', ended)))).toBe('ib-cycle-closed')
    expect(f.ib.reverseChanges).toHaveLength(1)
    expect(f.ib.cycles).toHaveLength(1)

    const w = makeFakes()
    const wid = await w.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-01'), reverseAboveTenths: 160 })
    await w.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [], null)
    const wfill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string) =>
      w.repos.ibFillRepo.insert({ runId: wid, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await wfill('buy', 10, 1_000_000n, '2026-12-02')
    await wfill('sell', 20, 600_000n, '2026-12-04')
    const deps = { repos: w.repos, now: { today: '2026-12-07', time: '05:00' } }
    expect((await ensureCycle((await w.repos.ibRunRepo.get(wid))!, w.repos, '2026-12-07')).waiting).toBe(true)
    w.ib.reverseChanges.push({ id: 1, runId: wid, cycleId: w.ib.cycles[0]!.id, effectiveOn: '2026-12-08', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })
    await w.repos.ibRunRepo.updateSettings(wid, { ...ibRunInput('TQQQ', 'Tq', '2026-12-01'), reverseAboveTenths: 150 }, 0)

    await takeBackReverseChange((await w.repos.ibRunRepo.get(wid))!, '2026-12-08', deps)
    expect(w.ib.reverseChanges).toEqual([])
    expect((await w.repos.ibRunRepo.get(wid))!.reverseAboveTenths).toBe(160)
    expect(w.ib.cycles).toHaveLength(1)
    expect(w.ib.logs).toEqual([])
  })
})
