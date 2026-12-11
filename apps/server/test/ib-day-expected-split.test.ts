import { describe, test, expect } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, silence } from './ib-day-fixture'
import { FRI, SPLIT, bar, waiting, type Setup, type SetupOpts } from './ib-expected-split-fixture'

const TEXT = `Tq (TQQQ): the split calendar lists 2-for-1 for ${IB_TODAY} and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split, and at once when you dismiss the calendar entry on the run's page (if it is wrong), enter the split or fix shares and price there.`

const TOLD = `${TEXT} The app keeps trying until 15:00 New York. If they never go out today, the day is held: it does not count toward reverse mode.`
const HOLD = (runId: number) => [{ id: expect.any(Number), runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' as const }]

const rows = (s: Setup) => s.f.ib.logs.map((l) => [l.kind, l.tradeDate])
const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

describe('the IB 04:30 job: a split the calendar lists and nothing has answered', () => {
  test('the 04:30 pass writes the skipped row, the day hold and one message with both lines; the 05:00 and 06:00 passes count the run waiting and add nothing', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      for (let pass = 0; pass < 2; pass++) {
        expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, waiting: 1 })
      }
      expect(rows(s)).toEqual([['skipped', IB_TODAY]])
      expect(s.f.ib.holds).toEqual(HOLD(s.runId))
      expect(s.sent).toEqual([TOLD])
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.ib.cycles).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('the first pass writes one skipped row, the day hold and the message, and a later pass adds nothing and counts the run waiting', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, skipped: 1 })
      expect(rows(s)).toEqual([['skipped', IB_TODAY]])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({
        blocked: 'split-expected', cycleSeq: 1, expectedSplit: { effectiveOn: IB_TODAY, numerator: 2, denominator: 1, ratioText: '2 : 1' },
      })
      expect(JSON.parse(s.f.ib.logs[0]!.ordersJson)).toEqual([])
      expect(s.f.ib.holds).toEqual(HOLD(s.runId))
      expect(s.sent).toEqual([TOLD])
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: TOLD })
      expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'active', holdReason: null })

      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
      expect(rows(s)).toEqual([['skipped', IB_TODAY]])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('an entry whose ratio could not be read blocks too, worded with its own text', async () => {
    const restore = silence()
    try {
      const s = await waiting({}, { digestLang: 'ko' })
      s.f.cal.rows[0]!.numerator = null
      s.f.cal.rows[0]!.denominator = null
      s.f.cal.rows[0]!.ratioText = 'two for one'
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent[0]).toContain(`${IB_TODAY}에 "two for one" 분할이 올라 있지만`)
    } finally {
      restore()
    }
  })

  test('the next morning, with the entry still unanswered, the run is skipped again', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, skipped: 1 })
      s.deps.today = () => '2026-12-09'
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ ...none, waiting: 1 })
      expect(rows(s)).toEqual([['skipped', IB_TODAY], ['skipped', '2026-12-09']])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toBe(TOLD)
      expect(s.f.ib.holds.map((h) => [h.fromDate, h.toDate])).toEqual([[IB_TODAY, '2026-12-09'], ['2026-12-09', '2026-12-10']])
    } finally {
      restore()
    }
  })

  test('the provider reporting the split at the 05:00 pass lets that pass plan and send as usual', async () => {
    const restore = silence()
    try {
      const opts: SetupOpts = { premarket: 505_000n }
      const s = await waiting(opts)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent).toEqual([TOLD])

      opts.splits = [SPLIT]
      opts.refreshed = [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)]
      opts.close = { date: IB_PREV, close: 500_000n }
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, sent: 1 })
      expect(s.f.priceSplits).toEqual([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, source: 'provider', recordedAt: expect.any(String) }])
      expect(rows(s)).toEqual([['skipped', IB_TODAY], ['morning', IB_TODAY]])
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
      expect(s.sent[1]).toContain('pre-market')
      expect(s.sent[1]).toContain('$50.50')
    } finally {
      restore()
    }
  })

  test.each([
    ['dismissed', 1_010_000n, (s: Setup) => s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)],
    ['covered by a manual correction', 101_000n, async (s: Setup) => {
      await s.f.repos.ibCorrectionRepo.insert({ runId: s.runId, kind: 'manual', effectiveOn: IB_TODAY, ratioNum: null, ratioDen: null, shares: 20, avgPrice: 500_000n, amountCents: null, note: null })
    }],
    ['answered by an owner\'s split', 505_000n, async (s: Setup) => { await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }) }],
  ])('an entry that is %s no longer blocks the run', async (_name, premarket, answer) => {
    const s = await waiting({ premarket })
    await answer(s)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, sent: 1 })
    expect(rows(s)).toEqual([['morning', IB_TODAY]])
  })

  test('a run on another ticker is not blocked by the entry, and a paused run on the ticker stays paused', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      await addIbRun(s.f, 'SOXL', 'Sx')
      const paused = await addIbRun(s.f, 'TQQQ', 'T2')
      await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 1, paused: 1, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.logs.map((l) => [l.runId, l.kind])).toEqual([[s.runId, 'skipped'], [s.f.ib.runs.find((r) => r.name === 'Sx')!.id, 'morning'], [paused, 'paused']])
    } finally {
      restore()
    }
  })
})

describe('the IB 04:30 job: the reference price of a run that waits', () => {
  const refs = (s: Setup) => s.f.ib.refs

  test('a pre-market price is stored as the day\'s reference, once however many passes', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: 505_000n })
      await runIbMorning(s.deps, { kind: 'early' })
      await runIbMorning(s.deps, { kind: 'early' })
      await runIbMorning(s.deps, { kind: 'retry' })
      expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(s.preCalls).toEqual([['TQQQ', IB_TODAY]])
    } finally {
      restore()
    }
  })

  test.each([['none', null], ['a failing fetch', 'throw'], ['no fetch wired', 'absent'], ['a zero price', 0n]] as const)(
    'with %s nothing is stored, and no last close stands in for it', async (_name, premarket) => {
      const restore = silence()
      try {
        const s = await waiting({ premarket })
        await runIbMorning(s.deps, { kind: 'early' })
        await runIbMorning(s.deps, { kind: 'retry' })
        expect(refs(s)).toEqual([])
      } finally {
        restore()
      }
    },
  )

  test('a missing price is tried again by the next pass, and a later one is stored', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: null })
      await runIbMorning(s.deps, { kind: 'early' })
      expect(refs(s)).toEqual([])
      s.deps.fetchPreMarketPrice = async () => 505_000n
      await runIbMorning(s.deps, { kind: 'early' })
      expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
    } finally {
      restore()
    }
  })

  test('a run that is not blocked is provisional on the last close, nothing stored', async () => {
    const s = await ibDaySetup({}, { premarket: null })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, sent: 1 })
    expect(s.f.ib.refs).toEqual([])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson).provisional).toBe(true)
  })
})
