import { describe, expect, spyOn, test } from 'bun:test'
import { renderIbUnsentFinal } from '@st/telegram/ib'
import { nyNowOf, orderDay } from '../src/domain/ib/order-day'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbStartupPass, runIbSlot } from '../src/pipeline/ib-startup'
import { inOrder, makeIbAfterSplit, makeIbPriceDrop } from '../src/wire/ib-after-split'
import { sendWaitingOrders, type IbWaitingSendDeps } from '../src/wire/ib-waiting-send'
import { bar, waiting, type Setup } from './ib-expected-split-fixture'
import { IB_TODAY, ibDaySetup, ibFill, seedCloses, silence, priceOfToday } from './ib-day-fixture'

/** 2026-12-24: the NYSE closes at 13:00, so the retry cutoff is 12:00; the previous trading day is 2026-12-23. */
const EVE = '2026-12-24'
const EVE_PREV = '2026-12-23'
const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const PRE = 1_010_000n
const CLOSE_LINE = "ib waiting orders: the day's close has passed or the order day is not today, the orders are left to the morning job:"
/** The given time New York on a day (winter: UTC-5). */
const at = (hhmm: string, day = EVE) => () => new Date(`${day}T${hhmm}:00-05:00`)
const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)
const FINAL_EVE = renderIbUnsentFinal({ name: 'Tq', ticker: 'TQQQ', date: EVE, until: '12:00', close: '13:00' }, 'en')

/** A run on TQQQ since Monday holding 10 shares, the closes stored on the old basis, and the calendar listing a 2-for-1 split for 2026-12-24. */
async function eveWaiting(now = '11:30'): Promise<Setup> {
  const s = await ibDaySetup({ today: () => EVE, now: at(now) }, { close: { date: EVE_PREV, close: 1_000_000n }, premarket: PRE })
  s.f.ib.cycles[0]!.startDate = '2026-12-21'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-21')
  await seedCloses(s.f, 'TQQQ', [['2026-12-21', 1_000_000n], [EVE_PREV, 1_000_000n]])
  s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: EVE }])
  return s
}

/** The sender of a dismissal or a calendar read, at `time` New York on 2026-12-24. */
const sender = (s: Setup, time: string): IbWaitingSendDeps => ({
  repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => EVE, now: at(time), fetchPriceOfToday: async (_t, d) => priceOfToday(PRE, d),
})

describe('an early-close day: the passes', () => {
  test('runIbSlot: 11:30 retry, 12:00 final, 12:30 to 15:00 over with no run served and no request', async () => {
    const restore = silence()
    try {
      const s = await eveWaiting()
      expect(await runIbSlot(s.deps)).toEqual({ ...none, skipped: 1 }) // 11:30: a retry pass writes the skip
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('no orders were sent yet')
      expect(s.sent[0]).toContain('The app keeps trying until 12:00 New York.')
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.holds).toHaveLength(1)

      s.deps.now = at('12:00')
      expect(await runIbSlot(s.deps)).toEqual({ ...none, waiting: 1 }) // 12:00: the final pass, the run is not served
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toBe(FINAL_EVE)

      const fetched = [...s.fetched]
      const preCalls = [...s.preCalls]
      for (const time of ['12:30', '13:00', '13:30', '14:00', '14:30', '15:00']) {
        s.deps.now = at(time)
        expect(await runIbSlot(s.deps)).toBe('over')
      }
      expect(s.fetched).toEqual(fetched)
      expect(s.preCalls).toEqual(preCalls)
      expect(s.sent).toHaveLength(2)
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.holds).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('the final message at 12:00 names 12:00 and 13:00', async () => {
    const restore = silence()
    try {
      const s = await eveWaiting('12:00')
      expect(await runIbSlot(s.deps)).toEqual({ ...none, skipped: 1 }) // the first block is at the final pass itself
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toBe(FINAL_EVE)
      expect(s.sent[1]).toContain('(12:00 New York)')
      expect(s.sent[1]).toContain('before 13:00')
      expect(s.sent[1]).not.toContain('15:00')
      expect(s.sent[1]).not.toContain('16:00')
      expect(s.f.notifications.at(-1)).toMatchObject({ runId: s.runId, text: FINAL_EVE })
    } finally {
      restore()
    }
  })
})

describe('an early-close day: the start-up pass', () => {
  test('the start-up pass runs at 11:50 and not at 12:10', async () => {
    const restore = silence()
    try {
      const s = await eveWaiting('11:50')
      expect(await runIbStartupPass(s.deps)).toEqual({ ...none, skipped: 1 })
      expect(s.fetched).toEqual(['TQQQ', 'TQQQ']) // the jump look's request and the split check's
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).not.toBe(FINAL_EVE) // never the final pass

      const late = await eveWaiting('12:10')
      expect(await runIbStartupPass(late.deps)).toBe('outside')
      expect(late.fetched).toEqual([])
      expect(late.preCalls).toEqual([])
      expect(late.sent).toEqual([])
      expect(late.f.ib.logs).toEqual([])
      expect(late.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })
})

describe('an early-close day: the close guard', () => {
  test('a dismissal at 13:30 sends nothing, one log line, the order day already the next trading day', async () => {
    const restore = silence()
    try {
      const s = await eveWaiting()
      expect(await runIbSlot(s.deps)).toEqual({ ...none, skipped: 1 })
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      expect(orderDay(nyNowOf({ today: () => EVE, now: at('13:30') }))).toBe('2026-12-28')

      const log = spyOn(console, 'log')
      const refs = [...s.f.ib.refs]
      expect(await sendWaitingOrders(sender(s, '13:30'), 'TQQQ', 'a dismissal')).toEqual(new Set())
      expect(log.mock.calls.filter((c) => c[0] === CLOSE_LINE)).toEqual([[CLOSE_LINE, { ticker: 'TQQQ', today: EVE, time: '13:30', orderDay: '2026-12-28' }]])
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.refs).toEqual(refs)
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a record at 13:30 sends nothing, one log line, and stores no reference', async () => {
    const restore = silence()
    try {
      const s = await eveWaiting()
      expect(await runIbSlot(s.deps)).toEqual({ ...none, skipped: 1 })
      const preCalls: [string, string][] = []
      const after = makeIbAfterSplit({
        repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => EVE, now: at('13:30'),
        fetchPriceOfToday: async (ticker: string, date: string) => { preCalls.push([ticker, date]); return priceOfToday(505_000n, date) },
      })
      const record = makeSplitRecorder({
        cycleStarts: async () => [],
        fetchBars: async () => ({ bars: [bar('2026-12-21', 500_000n), bar(EVE_PREV, 500_000n)], splits: [] }),
        repos: s.f.repos, today: () => EVE, onRecorded: inOrder('after a record:', [makeIbPriceDrop({ repos: s.f.repos }), after]),
      })
      const log = spyOn(console, 'log')
      const refs = [...s.f.ib.refs]
      await record('TQQQ', [{ date: EVE, numerator: 2, denominator: 1 }])
      expect(log.mock.calls.filter((c) => c[0] === CLOSE_LINE)).toEqual([[CLOSE_LINE, { ticker: 'TQQQ', today: EVE, time: '13:30', orderDay: '2026-12-28' }]])
      expect(preCalls).toEqual([])
      // the day's stored price is from before the split, so the record dropped it; nothing new is stored after the close
      expect(s.f.ib.refs).toEqual(refs.filter((r) => r.tradeDate !== EVE))
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a dismissal at 12:30, after the cutoff and before the close, still sends the orders once', async () => {
    const restore = silence()
    try {
      const s = await eveWaiting()
      expect(await runIbSlot(s.deps)).toEqual({ ...none, skipped: 1 })
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      expect(await sendWaitingOrders(sender(s, '12:30'), 'TQQQ', 'a dismissal')).toEqual(new Set([s.runId]))
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain(`Infinite Buying orders for ${EVE}`)
    } finally {
      restore()
    }
  })
})

describe('a full day keeps 15:00 as the final pass', () => {
  test('on a full day (2026-12-08) the final pass is 15:00 and a dismissal at 15:30 sends', async () => {
    const restore = silence()
    try {
      const at15 = (hhmm: string) => () => new Date(`${IB_TODAY}T${hhmm}:00-05:00`)
      const s = await waiting({ premarket: PRE }, { now: at15('14:30') })
      expect(await runIbSlot(s.deps)).toEqual({ ...none, skipped: 1 }) // 14:30: a retry pass
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('The app keeps trying until 15:00 New York.')

      s.deps.now = at15('15:00')
      expect(await runIbSlot(s.deps)).toEqual({ ...none, waiting: 1 }) // 15:00: the final pass
      const final = renderIbUnsentFinal({ name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, until: '15:00', close: '16:00' }, 'en')
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toBe(final)

      s.deps.now = at15('15:30')
      expect(await runIbSlot(s.deps)).toBe('over')
      expect(s.sent).toHaveLength(2)

      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      const deps: IbWaitingSendDeps = {
        repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: at15('15:30'), fetchPriceOfToday: async (_t, d) => priceOfToday(PRE, d),
      }
      expect(await sendWaitingOrders(deps, 'TQQQ', 'a dismissal')).toEqual(new Set([s.runId]))
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toHaveLength(3)
      expect(s.sent[2]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
    } finally {
      restore()
    }
  })
})
