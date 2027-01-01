import { test, expect } from 'bun:test'
import type { dayPlanSetup } from './ib-day-plan-repo-cases'

const by = { cause: 'split', splitOn: '2026-12-08' } as const

/** The cases of voided parts and of `fix` with `again`, part of `dayPlanRepoCases`. */
export function voidedPartCases(setup: () => ReturnType<typeof dayPlanSetup>) {
  const FIXED = 1_796_722_200
  const LATER = FIXED + 20_000
  type Setup = Awaited<ReturnType<typeof dayPlanSetup>>
  /** The day fixed with both parts and then voided by a cancel mark. */
  const voidedDay = async () => {
    const s = await setup()
    await s.repos.ibDayPlanRepo.fix([s.part('limit'), s.part('close')], s.log)
    await s.repos.ibDayCancelRepo.put(s.runId, '2026-12-08', by)
    return s
  }
  const second = ({ part }: Setup, fixedAt = LATER) => [part('limit', { ordersJson: '[1]', fixedAt }), part('close', { fixedAt })]
  const liveParts = async ({ repos, runId }: Setup) =>
    (await repos.ibDayPlanRepo.full(runId, '2026-12-08')).map((p) => [p.part, p.ordersJson, p.fixedAt])
  const oldParts = async ({ repos, runId }: Setup) =>
    (await repos.ibDayPlanRepo.voidedParts(runId, '2026-12-08')).map((p) => [p.part, p.voided, p.fixedAt])

  test('fix with again numbers the old parts, drops the mark and the notices books-changed and take-profit, and inserts the new parts and the morning row', async () => {
    const s = await voidedDay()
    const { repos, runId, log } = s
    for (const kind of ['books-changed', 'take-profit', 'settle-waiting'] as const) await repos.ibDayNoticeRepo.put(runId, '2026-12-08', kind)
    expect(await repos.ibDayPlanRepo.fix(second(s), log, { again: true })).toBeGreaterThan(0)
    expect(await liveParts(s)).toEqual([['limit', '[1]', LATER], ['close', '[]', LATER]])
    expect(await oldParts(s)).toEqual([['limit', 1, FIXED], ['close', 1, FIXED]])
    expect((await repos.ibDayPlanRepo.voidedParts(runId, '2026-12-08'))[0]).toMatchObject({ stateJson: '{}', explainJson: '[]' })
    expect(await repos.ibDayCancelRepo.get(runId, '2026-12-08')).toBeNull()
    expect(await repos.ibDayNoticeRepo.has(runId, '2026-12-08', 'books-changed')).toBe(false)
    expect(await repos.ibDayNoticeRepo.has(runId, '2026-12-08', 'take-profit')).toBe(false)
    expect(await repos.ibDayNoticeRepo.has(runId, '2026-12-08', 'settle-waiting')).toBe(true)
    expect((await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).map((r) => r.kind)).toEqual(['morning', 'morning'])
  })

  test('a second again makes voided 2', async () => {
    const s = await voidedDay()
    const { repos, runId, log } = s
    await repos.ibDayPlanRepo.fix(second(s), log, { again: true })
    await repos.ibDayCancelRepo.put(runId, '2026-12-08', by)
    expect(await repos.ibDayPlanRepo.fix(second(s, LATER + 100), log, { again: true })).toBeGreaterThan(0)
    expect(await oldParts(s)).toEqual([['limit', 2, LATER], ['close', 2, LATER], ['limit', 1, FIXED], ['close', 1, FIXED]])
    expect((await liveParts(s)).map((p) => p[2])).toEqual([LATER + 100, LATER + 100])
  })

  test('fix with again and no mark writes nothing and answers null', async () => {
    const s = await setup()
    const { repos, runId, log, part } = s
    await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
    expect(await repos.ibDayPlanRepo.fix(second(s), log, { again: true })).toBeNull()
    expect(await liveParts(s)).toEqual([['limit', '[]', FIXED], ['close', '[]', FIXED]])
    expect(await oldParts(s)).toEqual([])
    expect(await repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).toHaveLength(1)
  })

  test('a fix with again that cannot be written leaves the mark and the old parts as they are', async () => {
    const s = await voidedDay()
    const { repos, runId, log } = s
    await expect(repos.ibDayPlanRepo.fix(second(s), { ...log, kind: 'nope' as 'morning' }, { again: true })).rejects.toThrow()
    expect(await liveParts(s)).toEqual([['limit', '[]', FIXED], ['close', '[]', FIXED]])
    expect(await oldParts(s)).toEqual([])
    expect(await repos.ibDayCancelRepo.get(runId, '2026-12-08')).not.toBeNull()
  })

  test('listFrom, forDates, full and the fix of a part see live parts only', async () => {
    const s = await voidedDay()
    const { repos, runId, log, part } = s
    await repos.ibDayPlanRepo.fix([part('limit', { fixedAt: LATER })], log, { again: true })
    expect((await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08')).map((p) => p.part)).toEqual(['limit'])
    expect((await repos.ibDayPlanRepo.forDates(runId, ['2026-12-08'])).map((p) => p.part)).toEqual(['limit'])
    expect(await liveParts(s)).toEqual([['limit', '[]', LATER]])
    // The voided close part does not stand in the way of the live day's close part.
    expect(await repos.ibDayPlanRepo.fix([part('close')], log)).toBeGreaterThan(0)
  })

  test('unplanned and the backfill see live parts only', async () => {
    const s = await setup()
    const { repos, runId, voidLive, log, part } = s
    await repos.ibDayPlanRepo.fix([part('limit'), part('close')], log)
    const unplanned = async () => (await repos.ibDayLogRepo.unplanned()).filter((r) => r.runId === runId).map((r) => r.tradeDate)
    expect(await unplanned()).toEqual([])
    await voidLive(runId, '2026-12-08')
    expect(await unplanned()).toEqual(['2026-12-08'])
    expect(await repos.ibDayPlanRepo.listFrom(runId, '2026-12-08')).toEqual([])
    expect(await repos.ibDayPlanRepo.backfill([part('limit'), part('close')])).toBe(2)
  })

  test('voidedDays names the day and the newest live fixedAt, null while no part is live', async () => {
    const s = await voidedDay()
    const { repos, runId, voidLive, log, part } = s
    expect(await repos.ibDayPlanRepo.voidedDays(runId, '2026-12-08')).toEqual([])
    await repos.ibDayPlanRepo.fix([part('limit', { fixedAt: LATER }), part('close', { fixedAt: LATER + 5 })], log, { again: true })
    expect(await repos.ibDayPlanRepo.voidedDays(runId, '2026-12-08')).toEqual([{ tradeDate: '2026-12-08', liveSince: LATER + 5 }])
    expect(await repos.ibDayPlanRepo.voidedDays(runId, '2026-12-09')).toEqual([])
    await voidLive(runId, '2026-12-08')
    expect(await repos.ibDayPlanRepo.voidedDays(runId, '2026-12-08')).toEqual([{ tradeDate: '2026-12-08', liveSince: null }])
  })
}
