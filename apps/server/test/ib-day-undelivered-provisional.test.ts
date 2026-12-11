import { describe, expect, test } from 'bun:test'
import { logIbPlan } from '../src/domain/ib/resend'
import { loadIbDetail } from '../src/domain/ib/runs'
import { runIbMorning } from '../src/pipeline/ib-day'
import { servedToday } from '../src/pipeline/ib-day-skip'
import { runIbStartupPass } from '../src/pipeline/ib-startup'
import { sendIbOrders } from '../src/wire/ib-orders'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const ZERO = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const at = (day: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return Date.parse(`${day}T00:00:00Z`) + ((h! + 5) * 60 + m!) * 60_000
}

/** A run holding 10 shares since Monday whose Tuesday has no reference price stored: the plan for Tuesday is provisional. */
async function setup() {
  const net = { failing: false }
  const clock = { ms: at(IB_PREV, '20:00') }
  const texts: string[] = []
  const s = await ibDaySetup({
    now: () => new Date(clock.ms), today: () => (clock.ms < at(IB_TODAY, '00:00') ? IB_PREV : IB_TODAY),
    send: async (_c, text) => {
      if (net.failing) throw new Error('telegram down')
      texts.push(text)
    },
  }, { premarket: null })
  await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  const run = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
  const detail = async (today: string, time: string) => loadIbDetail(await run(), { repos: s.f.repos, now: nyNow(today, time) })
  const notify = () => ({ allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.f.repos.notificationRepo })
  /** The evening Resend: the plan of tomorrow logged and sent at 20:00 Monday. */
  const eveningResend = async () => {
    const logged = await logIbPlan(await run(), 'en', { repos: s.f.repos, now: nyNow(IB_PREV, '20:00') })
    if (logged === 'blocked') throw new Error('the plan is blocked')
    return sendIbOrders(notify(), s.f.repos.ibDayLogRepo, s.runId, logged, logged, 'en')
  }
  const rows = () => s.f.ib.logs.map((l) => [l.kind, l.delivery])
  return { ...s, net, clock, texts, run, detail, eveningResend, rows }
}

describe('an undelivered provisional message', () => {
  test('an evening Resend at 20:00 of a provisional plan whose sends all throw writes a provisional row with delivery none', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.net.failing = true
      expect(await s.eveningResend()).toEqual({ delivery: 'none', recorded: 1 })
      expect(s.rows()).toEqual([['provisional', 'none']])
      expect((await s.detail(IB_PREV, '21:00')).undelivered).toBe(true)
      expect((await s.detail(IB_TODAY, '04:00')).undelivered).toBe(true)

      // Before 04:30 nothing is retried: the start-up pass and the passes send nothing.
      s.net.failing = false
      s.clock.ms = at(IB_TODAY, '04:00')
      expect(await runIbStartupPass(s.deps)).toBe('outside')
      expect(s.texts).toEqual([])
      expect(s.rows()).toEqual([['provisional', 'none']])

      // The 04:30 pass sends the day's own `morning` row, which carries its own delivery and supersedes the provisional one.
      s.clock.ms = at(IB_TODAY, '04:30')
      expect(await servedToday(s.f.repos, await s.run(), IB_TODAY)).toBe(false)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...ZERO, sent: 1 })
      expect(s.rows()).toEqual([['provisional', 'none'], ['morning', 'telegram']])
      expect((await s.detail(IB_TODAY, '04:35')).undelivered).toBe(false)
    } finally {
      restore()
    }
  })

  test('a provisional row never makes servedToday true and never lifts a day hold', async () => {
    const restore = silence()
    try {
      const s = await setup()
      const hold = { runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' as const }
      await s.f.repos.ibHoldRepo.insert(hold)
      s.net.failing = true
      await s.eveningResend()
      expect(s.rows()).toEqual([['provisional', 'none']])
      s.clock.ms = at(IB_TODAY, '04:30')
      expect(await servedToday(s.f.repos, await s.run(), IB_TODAY)).toBe(false)
      expect((await s.f.repos.ibHoldRepo.listForRun(s.runId)).map((h) => h.fromDate)).toEqual([IB_TODAY])
    } finally {
      restore()
    }
  })
})
