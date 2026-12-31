import { describe, expect, test } from 'bun:test'
import { logStoredDay } from '../src/wire/ib-stored-send'
import { runIbMorning } from '../src/pipeline/ib-day'
import { sendChangedOrders } from '../src/wire/ib-orders'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const ZERO = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

const at = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return Date.parse(`${IB_TODAY}T00:00:00Z`) + ((h! + 5) * 60 + m!) * 60_000
}

/** A run holding 10 shares since Monday; `removeDayHold` throws while `hold.failing` (a lock timeout, a deadlock). */
async function setup() {
  const hold = { failing: false }
  const clock = { ms: at('04:30') }
  const texts: string[] = []
  const s = await ibDaySetup({ now: () => new Date(clock.ms), send: async (_c, text) => { texts.push(text) } })
  await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  const real = s.f.repos.ibHoldRepo.removeDayHold.bind(s.f.repos.ibHoldRepo)
  s.f.repos.ibHoldRepo.removeDayHold = async (runId, day) => {
    if (hold.failing) throw new Error('deadlock')
    return real(runId, day)
  }
  const run = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
  const rows = () => s.f.ib.logs.map((l) => [l.kind, l.delivery])
  const pass = (kind: 'early' | 'retry' | 'final', time: string) => {
    clock.ms = at(time)
    return runIbMorning(s.deps, { kind })
  }
  return { ...s, hold, texts, run, rows, pass }
}

describe('a throw between a row insert and its send turn writes none, so the next pass sends it again', () => {
  test('the 04:30 pass: removeDayHold throws, the row is none and the run failed; the 05:00 pass sends a resend row', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.hold.failing = true
      expect(await s.pass('early', '04:30')).toEqual({ ...ZERO, failed: 1 })
      expect(s.rows()).toEqual([['morning', 'none']])
      expect(s.texts.filter((t) => t.includes('Infinite Buying orders for'))).toEqual([])

      s.hold.failing = false
      expect(await s.pass('early', '05:00')).toEqual({ ...ZERO, sent: 1 })
      expect(s.rows()).toEqual([['morning', 'none'], ['resend', 'telegram']])
      expect(s.f.ib.plans.map((p) => p.part)).toEqual(['limit', 'close'])
      expect(s.texts.filter((t) => t.includes('Infinite Buying orders for'))).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a Resend: removeDayHold throws, the call rejects and the row is none; the next pass sends it', async () => {
    const restore = silence()
    try {
      const s = await setup()
      await s.pass('early', '04:30')
      s.hold.failing = true
      await expect(logStoredDay(await s.run(), 'en', { repos: s.f.repos, now: nyNow(IB_TODAY, '04:35') })).rejects.toThrow('deadlock')
      expect(s.rows()).toEqual([['morning', 'telegram'], ['resend', 'none']])

      s.hold.failing = false
      expect(await s.pass('early', '05:00')).toEqual({ ...ZERO, sent: 1 })
      expect(s.rows()).toEqual([['morning', 'telegram'], ['resend', 'none'], ['resend', 'telegram']])
    } finally {
      restore()
    }
  })

  test('a settle: removeDayHold throws, the answer is null and the row is none; the next pass sends it', async () => {
    const restore = silence()
    try {
      const s = await setup()
      await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
      await s.pass('early', '04:30')
      expect(s.rows()).toEqual([['morning', 'telegram']])

      await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
      s.hold.failing = true
      const deps = { repos: s.f.repos, now: nyNow(IB_TODAY, '10:00'), notify: { allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.f.repos.notificationRepo } }
      expect(await sendChangedOrders(await s.run(), 'en', deps)).toBeNull()
      expect(s.rows()).toEqual([['morning', 'telegram'], ['resend', 'none']])

      s.hold.failing = false
      expect(await s.pass('retry', '10:30')).toEqual({ ...ZERO, sent: 1 })
      // the books moved since the parts were fixed: the pass sends the stored orders, then the plain notice
      expect(s.rows()).toEqual([['morning', 'telegram'], ['resend', 'none'], ['resend', 'telegram'], ['changed', null]])
    } finally {
      restore()
    }
  })
})
