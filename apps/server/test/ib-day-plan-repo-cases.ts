import { test, expect } from 'bun:test'
import { ibRunInput } from './ib-day-fixture'
import { voidedPartCases } from './ib-day-plan-voided-cases'
import type { IbRepos, NewIbDayLog, NewIbDayPart } from '../src/domain/ib/repo-types'
import type { SplitEventRepo, SplitEventWrite } from '../src/domain/repo-types'

/** The writes of a cancel with the owner's pause, in the order the repository makes them. */
export const CANCEL_WRITES = ['status', 'owner hold', 'mark', 'row', 'day hold'] as const
export type CancelWrite = (typeof CANCEL_WRITES)[number]
export interface DayPlanSetup {
  repos: Pick<IbRepos, 'ibDayPlanRepo' | 'ibDayCancelRepo' | 'ibDayLogRepo' | 'ibHoldRepo' | 'ibRunRepo' | 'ibDayNoticeRepo'> & { splitEventRepo: SplitEventRepo }
  runId: number
  /** Makes that write of run `runId` fail with `refused: <write>`; the answer undoes it. */
  breakWrite(write: CancelWrite, runId: number): Promise<() => Promise<void>>
  /** Voids the day's live parts, under a number no write reaches, and inserts none, which no repository write does. */
  voidLive(runId: number, day: string): Promise<void>
}

/** A fresh run with the parts and the log row of one day. */
export async function dayPlanSetup(make: () => Promise<DayPlanSetup>) {
  const { repos, runId, breakWrite, voidLive } = await make()
  const part = (name: NewIbDayPart['part'], over: Partial<NewIbDayPart> = {}): NewIbDayPart => ({
    runId, tradeDate: '2026-12-08', part: name, cycleSeq: 1, ordersJson: '[]',
    price: { price: 101_000n, source: 'premarket', at: 1_796_722_200, candle: null },
    stateJson: '{}', explainJson: '[]', engineVersion: 6, fixedAt: 1_796_722_200, ...over,
  })
  const log: NewIbDayLog = { runId, tradeDate: '2026-12-08', kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 6 }
  return { repos, runId, breakWrite, voidLive, part, log }
}

/** The cases of the day plan, cancel mark, the cancel's one write and `unplanned`, run on the fake and on the database. `make` hands out a fresh run each call. */
export function dayPlanRepoCases(make: () => Promise<DayPlanSetup>) {
  const setup = () => dayPlanSetup(make)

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

  const by = { cause: 'split', splitOn: '2026-12-08' } as const
  const evidence = { splitTrigger: 'premarket', priceBefore: 1_000_000n, priceAfter: 500_000n } as const
  /** A cancel of a run that exists, so that a pause has a status to change. */
  const cancelSetup = async () => {
    const s = await setup()
    const runId = await s.repos.ibRunRepo.create(ibRunInput('TQQQ', `c-${Math.floor(Math.random() * 1e12)}`))
    const row: NewIbDayLog = { ...s.log, runId, kind: 'cancelled', delivery: 'pending' }
    const write = { runId, tradeDate: '2026-12-08', by, row, dayHoldTo: '2026-12-09' }
    const stored = async (): Promise<{ mark: unknown; rows: unknown[]; holds: unknown[]; run: string }> => ({
      mark: (await s.repos.ibDayCancelRepo.get(runId, '2026-12-08'))?.by ?? null,
      rows: (await s.repos.ibDayLogRepo.listForDate(runId, '2026-12-08')).map((l) => [l.kind, l.delivery]),
      holds: (await s.repos.ibHoldRepo.listForRun(runId)).map((h) => [h.reason, h.fromDate, h.toDate]),
      run: (await s.repos.ibRunRepo.get(runId))!.status,
    })
    return { ...s, runId, row, write, stored }
  }
  const NOTHING = { mark: null, rows: [], holds: [], run: 'active' }
  const DAY_HOLD = ['no-data', '2026-12-08', '2026-12-09']

  test('a cancel writes the mark, the cancelled row and the day hold together, once', async () => {
    const { repos, write, stored } = await cancelSetup()
    expect(await repos.ibDayCancelRepo.cancel(write)).toBeGreaterThan(0)
    const after = { mark: by, rows: [['cancelled', 'pending']], holds: [DAY_HOLD], run: 'active' }
    expect(await stored()).toEqual(after)
    expect(await repos.ibDayCancelRepo.cancel({ ...write, by: { cause: 'pause' } })).toBeNull()
    expect(await stored()).toEqual(after)
  })

  test('a cancel of a marked day with no cancelled row writes the row and the hold, and keeps the first cause', async () => {
    const { repos, runId, write, stored } = await cancelSetup()
    await repos.ibDayCancelRepo.put(runId, '2026-12-08', by)
    expect(await repos.ibDayCancelRepo.cancel({ ...write, by: { cause: 'pause' } })).toBeGreaterThan(0)
    expect(await stored()).toEqual({ mark: by, rows: [['cancelled', 'pending']], holds: [DAY_HOLD], run: 'active' })
  })

  test('a cancel with a pause writes the split hold and the status too, also with nothing fixed', async () => {
    const { repos, write, stored } = await cancelSetup()
    expect(await repos.ibDayCancelRepo.cancel({ ...write, row: null, pause: evidence })).toBeNull()
    expect(await stored()).toEqual({ mark: null, rows: [], holds: [['split-suspected', '2026-12-08', null]], run: 'paused' })
    expect((await repos.ibHoldRepo.listForRun(write.runId))[0]).toMatchObject(evidence)
    expect((await repos.ibRunRepo.get(write.runId))!.holdReason).toBe('split-suspected')
  })

  test('a cancel that cannot write its row or its day hold writes nothing, the pause included', async () => {
    const { repos, row, write, stored } = await cancelSetup()
    const badRow = { ...row, kind: 'nope' as 'cancelled' }
    await expect(repos.ibDayCancelRepo.cancel({ ...write, row: badRow })).rejects.toThrow()
    expect(await stored()).toEqual(NOTHING)
    await expect(repos.ibDayCancelRepo.cancel({ ...write, dayHoldTo: 'nope' })).rejects.toThrow()
    expect(await stored()).toEqual(NOTHING)
    await expect(repos.ibDayCancelRepo.cancel({ ...write, row: badRow, pause: evidence })).rejects.toThrow()
    expect(await stored()).toEqual(NOTHING)
  })

  const byPause = { cause: 'pause' } as const
  const OWNER_HOLD = ['owner', '2026-12-08', null]

  test("a cancel with the owner's pause writes the mark, the row, both holds and the status at once, with no hold reason", async () => {
    const { repos, runId, write, stored } = await cancelSetup()
    expect(await repos.ibDayCancelRepo.cancel({ ...write, by: byPause, pause: 'owner' })).toBeGreaterThan(0)
    const after = await stored()
    expect({ ...after, holds: [...after.holds].sort() }).toEqual({ mark: byPause, rows: [['cancelled', 'pending']], holds: [DAY_HOLD, OWNER_HOLD], run: 'paused' })
    expect((await repos.ibRunRepo.get(runId))!.holdReason).toBeNull()
  })

  test("the owner's pause of a day that is cancelled already writes the status and the owner hold only", async () => {
    const { repos, write, stored } = await cancelSetup()
    await repos.ibDayCancelRepo.cancel(write)
    expect(await repos.ibDayCancelRepo.cancel({ ...write, by: byPause, pause: 'owner' })).toBeNull()
    const after = await stored()
    expect({ ...after, holds: [...after.holds].sort() }).toEqual({ mark: by, rows: [['cancelled', 'pending']], holds: [DAY_HOLD, OWNER_HOLD], run: 'paused' })
  })

  test.each(CANCEL_WRITES)("a cancel with the owner's pause whose %s write fails writes nothing, and the next one writes it all", async (step) => {
    const { repos, runId, breakWrite, write, stored } = await cancelSetup()
    const paused = { ...write, by: byPause, pause: 'owner' as const }
    const mend = await breakWrite(step, runId)
    try {
      const failure = await repos.ibDayCancelRepo.cancel(paused).then(() => null, (e: Error) => e)
      // the database's refusal is the cause of the query's error
      expect(String(failure?.cause ?? failure)).toContain(`refused: ${step}`)
      expect(await stored()).toEqual(NOTHING)
    } finally {
      await mend()
    }
    expect(await repos.ibDayCancelRepo.cancel(paused)).toBeGreaterThan(0)
    const after = await stored()
    expect({ ...after, holds: [...after.holds].sort() }).toEqual({ mark: byPause, rows: [['cancelled', 'pending']], holds: [DAY_HOLD, OWNER_HOLD], run: 'paused' })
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

  test('a cancel with an event writes the mark, the cancelled row, the day hold, the run hold, the pause and the event, or nothing', async () => {
    const { repos, runId, row, write, stored } = await cancelSetup()
    const event: SplitEventWrite = {
      runId, effectiveOn: '2026-12-08', found: 'jump', numerator: null, denominator: null, seen: null, was: 'active', hadFills: false, at: 1000,
      ibHold: { from: '2026-12-08', as: evidence },
    }
    const failing = [
      { ...write, event, row: { ...row, kind: 'nope' as 'cancelled' } }, { ...write, event, dayHoldTo: 'nope' },
      { ...write, event: { ...event, found: 'nope' as 'jump' } },
    ]
    for (const bad of failing) {
      await expect(repos.ibDayCancelRepo.cancel(bad)).rejects.toThrow()
      expect(await stored()).toEqual(NOTHING)
      expect(await repos.splitEventRepo.listForRun(runId)).toEqual([])
    }
    expect(await repos.ibDayCancelRepo.cancel({ ...write, event })).toBeGreaterThan(0)
    const after = await stored()
    expect({ ...after, holds: [...after.holds].sort() }).toEqual({
      mark: by, rows: [['cancelled', 'pending']], holds: [DAY_HOLD, ['split-suspected', '2026-12-08', null]], run: 'paused',
    })
    expect(await repos.ibRunRepo.get(runId)).toMatchObject({ pauseCause: 'split', holdReason: 'split-suspected' })
    expect(await repos.splitEventRepo.listForRun(runId)).toHaveLength(1)
  })

  voidedPartCases(setup)
}
