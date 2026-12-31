import { test, expect } from 'bun:test'
import type { IbRepos, NewIbDayLog, NewIbDayPart } from '../src/domain/ib/repo-types'

export interface DayPlanSetup { repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo' | 'ibDayLogRepo'>; runId: number }

/** The cases of the day plan, cancel mark and `unplanned`, run on the fake and on the database. `make` hands out a fresh run each call. */
export function dayPlanRepoCases(make: () => Promise<DayPlanSetup>) {
  const setup = async () => {
    const { repos, runId } = await make()
    const part = (name: NewIbDayPart['part'], over: Partial<NewIbDayPart> = {}): NewIbDayPart => ({
      runId, tradeDate: '2026-12-08', part: name, cycleSeq: 1, ordersJson: '[]',
      price: { price: 101_000n, source: 'premarket', at: 1_796_722_200, candle: null },
      stateJson: '{}', explainJson: '[]', engineVersion: 6, fixedAt: 1_796_722_200, ...over,
    })
    const log: NewIbDayLog = { runId, tradeDate: '2026-12-08', kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 6 }
    return { repos, runId, part, log }
  }

  test('both parts and the log row are written together and read back', async () => {
    const { repos, runId, part, log } = await setup()
    const id = await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
    expect(id).toBeGreaterThan(0)
    const rows = await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08')
    expect(rows.map((r) => r.part)).toEqual(['limit', 'close'])
    expect(rows[0]!.price).toEqual({ price: 101_000n, source: 'premarket', at: 1_796_722_200, candle: null })
    expect('stateJson' in rows[0]!).toBe(false)
    expect((await repos.ibDayPlanRepo.full(runId, '2026-12-08'))[1]!.stateJson).toBe('{}')
  })

  test('a part is written once: a second fix writes nothing, no log row either', async () => {
    const { repos, runId, part, log } = await setup()
    await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
    expect(await repos.ibDayPlanRepo.fix([part('limit', { ordersJson: '[1]' }), part('close')], log)).toBeNull()
    expect((await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08'))[0]!.ordersJson).toBe('[]')
    expect(await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).toHaveLength(1)
  })

  test('the limit part is never fixed after the close part, nor the close part alone', async () => {
    const { repos, part, log } = await setup()
    expect(await repos.ibDayPlanRepo.fix([part('close')], log)).toBeNull()
    await repos.ibDayPlanRepo.fix([part('limit')], log)
    expect(await repos.ibDayPlanRepo.fix([part('close')], log)).toBeGreaterThan(0)
    expect(await repos.ibDayPlanRepo.fix([part('limit')], log)).toBeNull()
  })

  test('the limit part is never fixed beside a stored close part', async () => {
    const { repos, runId, part, log } = await setup()
    await repos.ibDayPlanRepo.backfill([part('close')])
    expect(await repos.ibDayPlanRepo.fix([part('limit')], log)).toBeNull()
    expect((await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08')).map((r) => r.part)).toEqual(['close'])
    expect(await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).toHaveLength(0)
  })

  test('no part is fixed on a day with a cancel mark, and the mark is written once', async () => {
    const { repos, runId, part, log } = await setup()
    expect(await repos.ibDayCancelRepo.put(runId, '2026-12-08', { cause: 'split', splitOn: '2026-12-08' })).toBe(true)
    expect(await repos.ibDayCancelRepo.put(runId, '2026-12-08', { cause: 'pause' })).toBe(false)
    expect(await repos.ibDayCancelRepo.get(runId, '2026-12-08')).toEqual({ tradeDate: '2026-12-08', by: { cause: 'split', splitOn: '2026-12-08' } })
    expect(await repos.ibDayCancelRepo.get(runId, '2026-12-09')).toBeNull()
    await repos.ibDayCancelRepo.put(runId, '2026-12-09', { cause: 'pause' })
    expect((await repos.ibDayCancelRepo.listFrom(runId, '2026-12-09'))[0]).toEqual({ tradeDate: '2026-12-09', by: { cause: 'pause' } })
    expect(await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)).toBeNull()
    expect(await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).toHaveLength(0)
  })

  test('a candle price keeps its size and start', async () => {
    const { repos, runId, part, log } = await setup()
    const price = { price: 99_000n, source: 'candle' as const, at: 1_796_742_000, candle: { size: '30m' as const, startAt: 1_796_740_200 } }
    await repos.ibDayPlanRepo.fix([part('limit'), part('close', { price })], log)
    expect((await repos.ibDayPlanRepo.forDates(runId, ['2026-12-08']))[1]!.price).toEqual(price)
    expect(await repos.ibDayPlanRepo.forDates(runId, [])).toEqual([])
  })

  test('backfill writes a day without a part once, with no log row', async () => {
    const { repos, runId, part } = await setup()
    expect(await repos.ibDayPlanRepo.backfill([part('limit', { price: null, cycleSeq: null }), part('close')])).toBe(2)
    expect(await repos.ibDayPlanRepo.backfill([part('limit', { ordersJson: '[1]' }), part('close')])).toBe(0)
    const [limit] = await repos.ibDayPlanRepo.full(runId, '2026-12-08')
    expect([limit!.price, limit!.cycleSeq, limit!.ordersJson]).toEqual([null, null, '[]'])
    expect(await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).toHaveLength(0)
  })

  test('a log row holds the parts it was written with, null when it names none', async () => {
    const { repos, runId, part, log } = await setup()
    await repos.ibDayLogRepo.insert({ ...log, kind: 'skipped' })
    await repos.ibDayPlanRepo.fix([part('limit'), part('close')], { ...log, parts: 'both' })
    expect((await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).map((r) => r.parts)).toEqual([null, 'both'])
    expect((await repos.ibDayLogRepo.latestForDate(runId, '2026-12-08', ['morning']))!.parts).toBe('both')
  })

  test('unplanned answers the newest sent row of each day without a plan', async () => {
    const { repos, runId, part, log } = await setup()
    await repos.ibDayLogRepo.insert({ ...log, tradeDate: '2026-12-07' })
    const second = await repos.ibDayLogRepo.insert({ ...log, tradeDate: '2026-12-07', kind: 'resend', at: 1_796_650_000 })
    await repos.ibDayLogRepo.insert({ ...log, tradeDate: '2026-12-07', kind: 'skipped' })
    await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
    const mine = (await repos.ibDayLogRepo.unplanned()).filter((r) => r.runId === runId)
    expect(mine).toEqual([{ id: second, runId, tradeDate: '2026-12-07', at: 1_796_650_000 }])
  })
}
