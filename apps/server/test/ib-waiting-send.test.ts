import { describe, expect, spyOn, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { sendWaitingOrders, type IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import { AT_09_40, waiting, type Setup } from './ib-expected-split-fixture'
import { IB_PREV, IB_TODAY, seedCloses, silence, priceOfToday } from './ib-day-fixture'

const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)
const PRE = 1_010_000n
const CLOSE_LINE = "ib waiting orders: the day's close has passed or the order day is not today, the orders are left to the morning job:"

/** The sender's deps, at `at` (09:40 by default). */
const sender = (s: Setup, at: Date = AT_09_40(), today = IB_TODAY): IbWaitingSendDeps => ({
  repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => today, now: () => at, fetchPriceOfToday: async (_t, d) => priceOfToday(PRE, d),
})

/** A run skipped `split-expected` by the 07:00 pass, then the calendar's entry dismissed: nothing blocks it any more. */
async function dismissedAfterSkip(premarket: bigint | null = PRE): Promise<Setup> {
  const s = await waiting({ premarket })
  expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
  await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
  return s
}

const pending = (ticker: string) => ({ ticker, effectiveOn: IB_PREV, numerator: 2, denominator: 1, quiet: false })

describe('sendWaitingOrders', () => {
  test('sends a waiting run once; a second call sends nothing', async () => {
    const restore = silence()
    try {
      const s = await dismissedAfterSkip()
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.holds.map((h) => [h.runId, h.reason, h.fromDate])).toEqual([[s.runId, 'no-data', IB_TODAY]])
      const log = spyOn(console, 'log')
      expect(await sendWaitingOrders(sender(s), 'tqqq', [], 'a dismissal')).toEqual(new Set([s.runId]))
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.logs[1]!.parts).toBe('both')
      expect(s.f.ib.plans.map((p) => p.part)).toEqual(['limit', 'close'])
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(log.mock.calls.filter((c) => c[0] === 'ib orders sent after a dismissal:')).toEqual([['ib orders sent after a dismissal:', { runId: s.runId, ticker: 'TQQQ' }]])

      expect(await sendWaitingOrders(sender(s), 'TQQQ')).toEqual(new Set())
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.sent).toHaveLength(2)
    } finally {
      restore()
    }
  })

  test('nothing without a skipped row today, nothing for a run sent', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: PRE })
      s.f.cal.rows.length = 0
      expect(await sendWaitingOrders(sender(s), 'TQQQ')).toEqual(new Set())
      expect(kinds(s)).toEqual([])

      const row = { runId: s.runId, ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
      await s.f.repos.ibDayLogRepo.insert({ ...row, tradeDate: IB_PREV, kind: 'skipped', stateJson: '{"blocked":"no-data","cycleSeq":1}' })
      expect(await sendWaitingOrders(sender(s), 'TQQQ')).toEqual(new Set())

      await s.f.repos.ibDayLogRepo.insert({ ...row, tradeDate: IB_TODAY, kind: 'skipped', stateJson: '{"blocked":"no-data","cycleSeq":1}' })
      await s.f.repos.ibDayLogRepo.insert({ ...row, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}' })
      expect(await sendWaitingOrders(sender(s), 'TQQQ')).toEqual(new Set())
      expect(kinds(s)).toEqual(['skipped', 'skipped', 'resend'])
      expect(s.sent).toHaveLength(0)

      // after the close with no waiting run the close guard is not reached: no line
      const log = spyOn(console, 'log')
      const at16 = new Date(`${IB_TODAY}T21:00:00Z`) // winter: New York is UTC-5
      expect(await sendWaitingOrders(sender(s, at16), 'TQQQ')).toEqual(new Set())
      expect(log.mock.calls.filter((c) => c[0] === CLOSE_LINE)).toEqual([])
    } finally {
      restore()
    }
  })

  test('nothing at 16:00 on a full day, one log line', async () => {
    const restore = silence()
    try {
      const s = await dismissedAfterSkip()
      const log = spyOn(console, 'log')
      const refs = [...s.f.ib.refs]
      const at16 = new Date(`${IB_TODAY}T21:00:00Z`) // winter: New York is UTC-5
      expect(await sendWaitingOrders(sender(s, at16), 'TQQQ')).toEqual(new Set())
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.refs).toEqual(refs)
      expect(log.mock.calls.filter((c) => c[0] === CLOSE_LINE)).toEqual([[CLOSE_LINE, { ticker: 'TQQQ', today: IB_TODAY, time: '16:00', orderDay: '2026-12-09' }]])
      expect(s.f.ib.holds).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('nothing at 13:00 on 2026-12-24, when the order day has turned to 2026-12-28; the minute before it sends', async () => {
    const restore = silence()
    try {
      const EVE = '2026-12-24'
      const s = await waiting({ premarket: PRE })
      s.f.cal.rows.length = 0
      await seedCloses(s.f, 'TQQQ', [['2026-12-23', 1_000_000n]])
      await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: EVE, toDate: '2026-12-28', reason: 'no-data' })
      await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: EVE, kind: 'skipped', stateJson: '{"blocked":"no-data","cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
      const log = spyOn(console, 'log')
      const at = (hhmm: string) => sender(s, new Date(`${EVE}T${hhmm}:00Z`), EVE) // 18:00Z is 13:00 New York in winter

      expect(await sendWaitingOrders(at('18:00'), 'TQQQ')).toEqual(new Set())
      expect(kinds(s)).toEqual(['skipped'])
      expect(log.mock.calls.filter((c) => c[0] === CLOSE_LINE)).toEqual([[CLOSE_LINE, { ticker: 'TQQQ', today: EVE, time: '13:00', orderDay: '2026-12-28' }]])

      expect(await sendWaitingOrders(at('17:59'), 'TQQQ')).toEqual(new Set([s.runId]))
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('a run still blocked by another entry is sent nothing and keeps its hold', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: PRE })
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      const [older] = s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-02' }])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows.find((r) => r.effectiveOn === IB_TODAY)!.id)

      const refs = [...s.f.ib.refs]
      expect(await sendWaitingOrders(sender(s), 'TQQQ')).toEqual(new Set())
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.f.ib.refs).toEqual(refs)

      await s.f.repos.splitCalendarRepo.dismiss(older!.id)
      expect(await sendWaitingOrders(sender(s), 'TQQQ')).toEqual(new Set([s.runId]))
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('a pending split of the ticker: nothing is sent, no reference is stored and the hold stays; once it is recorded the run is sent', async () => {
    const restore = silence()
    try {
      const s = await dismissedAfterSkip(null)
      await s.f.repos.priceSplitPendingRepo.put([pending('TQQQ')])
      const log = spyOn(console, 'log')
      expect(await sendWaitingOrders(sender(s), 'TQQQ', [], 'a dismissal')).toEqual(new Set())
      expect(log.mock.calls.filter((c) => c[0] === 'ib orders after a dismissal: a split of the ticker is pending, nothing is sent:')).toEqual([
        ['ib orders after a dismissal: a split of the ticker is pending, nothing is sent:', { ticker: 'TQQQ' }],
      ])
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.refs).toEqual([])
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.sent).toHaveLength(1)

      await s.f.repos.priceSplitPendingRepo.remove('TQQQ', [IB_PREV])
      expect(await sendWaitingOrders(sender(s), 'TQQQ', [], 'a dismissal')).toEqual(new Set([s.runId]))
      expect(kinds(s)).toEqual(['skipped', 'morning'])
    } finally {
      restore()
    }
  })

  test('never rejects: a failing read is logged and answers nothing', async () => {
    const restore = silence()
    try {
      const s = await dismissedAfterSkip()
      s.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
      expect(await sendWaitingOrders(sender(s), 'TQQQ')).toEqual(new Set())
      expect(kinds(s)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })
})
