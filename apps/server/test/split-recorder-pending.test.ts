import { describe, it, expect } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import type { PendingSplitRow } from '../src/domain/repo-types'
import { AS_RECORDED, OLD, quietly, setup, SPLIT } from './split-recorder-fixture'

const NOW = Date.UTC(2026, 11, 16, 15, 0, 0)
const HOUR = 3_600_000
const OLDER: SplitEvent = { date: '2026-12-03', numerator: 1, denominator: 4 }

const row = (over: Partial<PendingSplitRow> = {}): PendingSplitRow => ({
  ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: NOW - 5 * HOUR, lastTriedAtMs: NOW - HOUR, ...over,
})
const start = (opts: { today?: string } = {}) => setup({ now: NOW, ...opts })

describe('makeSplitRecorder: a split that could not be recorded is remembered', () => {
  it('a failed refresh writes a pending row with the call\'s quiet and counts the day once', async () => {
    for (const quiet of [false, true]) {
      const s = await start()
      s.provider.fail = true

      const failed = await quietly(() => s.record('AAA', [SPLIT, SPLIT], { quiet }))

      expect(failed.out).toEqual({ recorded: 0, pending: 1 })
      expect(s.f.pendingSplits).toMatchObject([{ ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet }])
      expect(s.f.priceSplits).toEqual([])
    }
  })

  it('a failed group write writes every member pending and records none, and leaves the stored prices', async () => {
    const s = await start()
    s.provider.splits = [OLDER]
    s.f.repos.priceSplitRepo.recordGroup = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT], { quiet: false }))

    expect(failed.out).toEqual({ recorded: 0, pending: 2 })
    expect(failed.logged).toBe(1)
    expect(s.f.priceSplits).toEqual([])
    expect(Object.values(await s.closes()).every((c) => c === OLD)).toBe(true)
    expect(s.told).toEqual([])
    // the reported split keeps the call's quiet; the one the answer added is judged as joined
    expect(s.f.pendingSplits).toMatchObject([
      { effectiveOn: OLDER.date, numerator: 1, denominator: 4, quiet: true },
      { effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet: false },
    ])
  })

  it('a day that fails in two refreshes of one call counts once', async () => {
    const s = await setup()
    s.provider.splits = [{ date: '2026-12-05', numerator: 3, denominator: 1 }] // listed by both refreshes
    s.f.repos.priceSplitRepo.recordGroup = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [OLDER, { ...SPLIT, date: '2026-12-10' }]))

    expect(s.calls).toHaveLength(2)
    expect(failed.out).toEqual({ recorded: 0, pending: 3 }) // 12-03, 12-05 and 12-10, not 4
    expect(failed.logged).toBe(2)
  })

  it('a failed read of what is stored stores every reported split that has come as pending, as reported, and counts it', async () => {
    for (const [quiet, read] of [[false, 'splits'], [true, 'oldest day']] as const) {
      const s = await start()
      const broken = async () => { throw new Error('db down') }
      if (read === 'splits') s.f.repos.priceSplitRepo.listForTicker = broken
      else s.f.repos.priceHistoryRepo.oldestDate = broken

      const failed = await quietly(() => s.record('AAA', [SPLIT, { ...SPLIT, date: '2026-12-10' }, { ...SPLIT, date: '2026-12-17' }], { quiet }))

      expect(failed.out, `${read} read fails`).toEqual({ recorded: 0, pending: 2 })
      expect(failed.logged, `${read} read fails`).toBe(1)
      expect(s.f.pendingSplits, `${read} read fails`).toMatchObject([
        { ticker: 'AAA', effectiveOn: '2026-12-10', numerator: 2, denominator: 1, quiet },
        { ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet },
      ])
      expect(s.calls, `${read} read fails`).toEqual([])
    }
  })

  it('a call with no report retries a pending row tried an hour or more ago, records it and removes the row', async () => {
    const s = await start()
    s.provider.splits = [SPLIT] // the provider still reports it
    s.f.pendingSplits.push(row({ lastTriedAtMs: NOW - HOUR }))

    expect(await s.record('AAA', [])).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toHaveLength(1)
    expect(s.f.pendingSplits).toEqual([])
    expect(s.f.priceSplits).toMatchObject([{ ...AS_RECORDED, source: 'provider' }])
    expect(s.contexts).toHaveLength(1)
  })

  it('a pending row tried less than an hour ago waits, reported again with its ratio or not: no provider request, its day counts as pending; an hour on, or with retryAll, it is tried', async () => {
    for (const reported of [[], [SPLIT]]) {
      const s = await start()
      s.provider.splits = [SPLIT]
      s.f.pendingSplits.push(row({ lastTriedAtMs: NOW - 59 * 60_000 }))
      expect(await s.record('AAA', reported), `${reported.length} reported`).toEqual({ recorded: 0, pending: 1 })
      expect(s.calls, `${reported.length} reported`).toEqual([])
      expect(s.f.priceSplits, `${reported.length} reported`).toEqual([])
      expect(s.f.pendingSplits, `${reported.length} reported`).toEqual([row({ lastTriedAtMs: NOW - 59 * 60_000 })])

      expect(await s.record('AAA', reported, { retryAll: true }), `${reported.length} reported`).toEqual({ recorded: 1, pending: 0 })
      expect(s.calls, `${reported.length} reported`).toHaveLength(1)
      expect(s.f.pendingSplits, `${reported.length} reported`).toEqual([])
    }

    const due = await start()
    due.f.pendingSplits.push(row({ lastTriedAtMs: NOW - HOUR }))
    expect(await due.record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })
    expect(due.calls).toHaveLength(1)
  })

  it('a waiting row the covering refresh lists is recorded with the reported split and its row goes', async () => {
    const s = await start()
    s.f.pendingSplits.push(row({ effectiveOn: '2026-12-10', lastTriedAtMs: NOW - 1000 }))
    s.provider.splits = [{ date: '2026-12-10', numerator: 2, denominator: 1 }]

    // the covering refresh lists the waiting day, so it is recorded with the reported one and its row goes
    expect(await s.record('AAA', [SPLIT])).toEqual({ recorded: 2, pending: 0 })
    expect(s.f.pendingSplits).toEqual([])
    expect(s.written.map((w) => w.day)).toEqual(['2026-12-10', SPLIT.date])
  })

  it('a failed retry sets last_tried_at (tried); a new failure puts', async () => {
    const s = await start()
    s.provider.fail = true
    s.f.pendingSplits.push(row({ lastTriedAtMs: NOW - 2 * HOUR }))
    const repo = s.f.repos.priceSplitPendingRepo
    const tried: unknown[] = []
    const put: unknown[] = []
    const triedOne = repo.tried
    const putOne = repo.put
    repo.tried = async (ticker, days) => { tried.push([ticker, days]); return triedOne(ticker, days) }
    repo.put = async (rows) => { put.push(rows); return putOne(rows) }

    const retried = await quietly(() => s.record('AAA', []))

    expect(retried.out).toEqual({ recorded: 0, pending: 1 })
    expect(tried).toEqual([['AAA', [SPLIT.date]]])
    expect(put).toEqual([])
    expect(s.f.pendingSplits[0]!.lastTriedAtMs).not.toBe(NOW - 2 * HOUR) // set by the repository's own clock

    const fresh = await start()
    fresh.provider.fail = true
    const freshRepo = fresh.f.repos.priceSplitPendingRepo
    const freshPut: unknown[] = []
    const freshTried: unknown[] = []
    const freshPutOne = freshRepo.put
    freshRepo.put = async (rows) => { freshPut.push(rows); return freshPutOne(rows) }
    freshRepo.tried = async (...args) => { freshTried.push(args) }

    await quietly(() => fresh.record('AAA', [SPLIT]))

    expect(freshPut).toEqual([[{ ticker: 'AAA', effectiveOn: SPLIT.date, numerator: 2, denominator: 1, quiet: false }]])
    expect(freshTried).toEqual([])
  })

  it('the request\'s own report of a pending day is tried at once and its ratio wins; the row\'s quiet is kept', async () => {
    const s = await start()
    s.f.pendingSplits.push(row({ numerator: 3, denominator: 1, quiet: true, lastTriedAtMs: NOW - 1000 }))

    expect(await s.record('AAA', [SPLIT], { quiet: false })).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: SPLIT.date, numerator: 2, denominator: 1 }])
    expect(s.f.pendingSplits).toEqual([])

    const failing = await start()
    failing.provider.fail = true
    failing.f.pendingSplits.push(row({ numerator: 3, denominator: 1, quiet: true, lastTriedAtMs: NOW - 1000 }))

    expect((await quietly(() => failing.record('AAA', [SPLIT], { quiet: false }))).out).toEqual({ recorded: 0, pending: 1 })
    // the row takes the ratio the request reported, so that a later retry uses the provider's latest, and keeps how it arrived
    expect(failing.f.pendingSplits).toMatchObject([{ numerator: 2, denominator: 1, quiet: true }])
  })

  it('a pending row, due or waiting, that the covering refresh no longer lists and no request reported is dropped with one warning and not counted', async () => {
    for (const lastTriedAtMs of [NOW - 2 * HOUR, NOW - 1000]) {
      const s = await start()
      s.f.pendingSplits.push(row({ effectiveOn: '2026-12-10', numerator: 3, lastTriedAtMs }))

      const out = await quietly(() => s.record('AAA', [SPLIT]))

      expect(out.out, `tried ${NOW - lastTriedAtMs} ms ago`).toEqual({ recorded: 1, pending: 0 })
      expect(out.warned, `tried ${NOW - lastTriedAtMs} ms ago`).toEqual(['[splits] AAA: the provider no longer reports the split of 2026-12-10; it is no longer retried'])
      expect(s.f.pendingSplits, `tried ${NOW - lastTriedAtMs} ms ago`).toEqual([])
      expect(s.f.priceSplits.map((r) => r.effectiveOn), `tried ${NOW - lastTriedAtMs} ms ago`).toEqual([SPLIT.date])
    }

    const alone = await start()
    alone.f.pendingSplits.push(row({ effectiveOn: '2026-12-10', numerator: 3, lastTriedAtMs: NOW - 2 * HOUR }))
    const none = await quietly(() => alone.record('AAA', []))
    expect(none.out).toEqual({ recorded: 0, pending: 0 })
    expect(alone.calls).toHaveLength(1)
    expect(alone.f.pendingSplits).toEqual([])
    expect(alone.f.priceSplits).toEqual([])
  })

  it('a pending split dated today is never dropped by a refresh that ends on the last finished day', async () => {
    const s = await start() // today 2026-12-16, last finished 2026-12-15
    const TODAY = '2026-12-16'
    s.f.pendingSplits.push(row({ effectiveOn: TODAY, lastTriedAtMs: NOW - 1000 }))

    const out = await quietly(() => s.record('AAA', [SPLIT]))

    expect(out.warned).toEqual([])
    expect(out.out).toEqual({ recorded: 1, pending: 1 }) // the reported split is recorded; the waiting split of today still waits
    expect(s.f.pendingSplits).toMatchObject([{ effectiveOn: TODAY }])

    const due = await start()
    due.f.pendingSplits.push(row({ effectiveOn: TODAY, lastTriedAtMs: NOW - 2 * HOUR }))
    expect(await due.record('AAA', [])).toEqual({ recorded: 1, pending: 0 })
    expect(due.f.priceSplits.map((r) => r.effectiveOn)).toEqual([TODAY])
  })

  it('a pending row, due or waiting, whose day the provider\'s row has with the same ratio is removed, not counted, and asks the provider nothing', async () => {
    // a waiting one: written back by a failed call that lost the race to the record
    for (const lastTriedAtMs of [NOW - 2 * HOUR, NOW - 60_000]) {
      const s = await start()
      await s.f.repos.priceSplitRepo.record(AS_RECORDED, [])
      s.f.pendingSplits.push(row({ lastTriedAtMs }))

      expect(await s.record('AAA', []), `tried ${NOW - lastTriedAtMs} ms ago`).toEqual({ recorded: 0, pending: 0 })

      expect(s.calls, `tried ${NOW - lastTriedAtMs} ms ago`).toEqual([])
      expect(s.f.pendingSplits, `tried ${NOW - lastTriedAtMs} ms ago`).toEqual([])
      expect(s.told, `tried ${NOW - lastTriedAtMs} ms ago`).toEqual([])
    }
  })

  it('a failed read of the pending rows is logged and counts as none', async () => {
    const s = await start()
    s.f.repos.priceSplitPendingRepo.list = async () => { throw new Error('db down') }

    const empty = await quietly(() => s.record('AAA', []))
    expect(empty.out).toEqual({ recorded: 0, pending: 0 })
    expect(empty.logged).toBe(1)

    const reported = await quietly(() => s.record('AAA', [SPLIT]))
    expect(reported.out).toEqual({ recorded: 1, pending: 0 })
    expect(reported.logged).toBe(1)
  })

  it('a pending row that cannot be stored is logged, and the day still counts', async () => {
    const s = await start()
    s.provider.fail = true
    s.f.repos.priceSplitPendingRepo.put = async () => { throw new Error('db down') }

    const failed = await quietly(() => s.record('AAA', [SPLIT]))

    expect(failed.out).toEqual({ recorded: 0, pending: 1 })
    expect(failed.logged).toBe(2) // the failed refresh, the failed write of its row
  })
})
