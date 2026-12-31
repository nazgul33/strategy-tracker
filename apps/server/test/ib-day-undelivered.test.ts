import { describe, expect, test } from 'bun:test'
import { loadIbDetail } from '../src/domain/ib/runs'
import { runIbMorning } from '../src/pipeline/ib-day'
import { servedToday } from '../src/pipeline/ib-day-skip'
import { sendChangedOrders, sendIbOrders } from '../src/wire/ib-orders'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'
import { logStoredDay } from '../src/wire/ib-stored-send'
import { fixSent, holdingDay } from './ib-plan-fixture'

const REPLACE = 'These replace the orders sent earlier today.'
const ZERO = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

/** The New York clock of the job, winter (UTC-5): `at('05:00')` is 05:00 on `day`. */
const at = (hhmm: string, day = IB_TODAY) => {
  const [h, m] = hhmm.split(':').map(Number)
  return Date.parse(`${day}T00:00:00Z`) + ((h! + 5) * 60 + m!) * 60_000
}

/** A run holding 10 shares since Monday, Monday's close stored; a `send` that throws while `net.failing`; the job's clock at `clock.ms`. */
async function setup(o: { allowedChatIds?: string[] } = {}) {
  const net = { failing: false }
  const clock = { ms: at('04:30') }
  const texts: string[] = []
  const s = await ibDaySetup({
    now: () => new Date(clock.ms), allowedChatIds: o.allowedChatIds ?? ['c1'],
    send: async (_c, text) => {
      if (net.failing) throw new Error('telegram down')
      texts.push(text)
    },
  })
  await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  const run = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
  const pass = (kind: 'early' | 'retry' | 'final', time: string) => {
    clock.ms = at(time)
    return runIbMorning(s.deps, { kind })
  }
  const rows = () => s.f.ib.logs.map((l) => [l.kind, l.delivery])
  const served = async () => servedToday(s.f.repos, await run(), IB_TODAY)
  const detail = async (time: string, day = IB_TODAY) => loadIbDetail(await run(), { repos: s.f.repos, now: nyNow(day, time) })
  const notify = () => ({ allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.f.repos.notificationRepo })
  return { ...s, net, clock, texts, run, pass, rows, served, detail, notify }
}

describe('an undelivered orders message is sent again by the passes', () => {
  test('a 04:30 message whose sends all throw leaves the run unserved; the 05:00 pass sends a resend row with no replace head', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.net.failing = true
      expect(await s.pass('early', '04:30')).toEqual({ ...ZERO, sent: 1 })
      expect(s.rows()).toEqual([['morning', 'none']])
      expect(await s.served()).toBe(false)

      s.net.failing = false
      expect(await s.pass('early', '05:00')).toEqual({ ...ZERO, sent: 1 })
      expect(s.rows()).toEqual([['morning', 'none'], ['resend', 'telegram']])
      expect(s.texts).toHaveLength(1)
      expect(s.texts[0]).not.toContain(REPLACE)
      expect(s.texts[0]).toContain('Infinite Buying orders for')
      expect(await s.served()).toBe(true)
      expect(await s.pass('early', '06:00')).toEqual(ZERO)
      expect(s.texts).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a second failure counts failed; the pass after it sends', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.net.failing = true
      await s.pass('early', '04:30')
      expect(await s.pass('early', '05:00')).toEqual({ ...ZERO, failed: 1 })
      expect(s.rows()).toEqual([['morning', 'none'], ['resend', 'none']])
      expect(await s.served()).toBe(false)

      s.net.failing = false
      expect(await s.pass('early', '06:00')).toEqual({ ...ZERO, sent: 1 })
      expect(s.rows()).toEqual([['morning', 'none'], ['resend', 'none'], ['resend', 'telegram']])
      expect(s.texts[0]).not.toContain(REPLACE)
    } finally {
      restore()
    }
  })

  test('a retry slot after the early passes counts too, and a served run is idle', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.net.failing = true
      await s.pass('early', '04:30')
      s.net.failing = false
      expect(await s.pass('retry', '07:00')).toEqual({ ...ZERO, sent: 1 })
      expect(await s.pass('retry', '07:30')).toBe('idle')
    } finally {
      restore()
    }
  })

  test('a web row is never retried', async () => {
    const s = await setup({ allowedChatIds: [] })
    expect(await s.pass('early', '04:30')).toEqual({ ...ZERO, sent: 1 })
    expect(s.rows()).toEqual([['morning', 'web']])
    expect(await s.served()).toBe(true)
    expect(await s.pass('early', '05:00')).toEqual(ZERO)
    expect(await s.pass('retry', '07:00')).toBe('idle')
    expect(s.rows()).toEqual([['morning', 'web']])
    expect(s.texts).toEqual([])
  })

  test('an expected split holds the retry back', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.net.failing = true
      await s.pass('early', '04:30')
      s.net.failing = false
      s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
      expect(await s.pass('early', '05:00')).toEqual(ZERO)
      expect(s.rows()).toEqual([['morning', 'none']])
      expect(s.texts.filter((t) => t.includes('Infinite Buying orders for'))).toEqual([])
    } finally {
      restore()
    }
  })

  test('a later delivered Resend clears the day', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.net.failing = true
      await s.pass('early', '04:30')
      s.net.failing = false
      expect((await s.detail('05:00')).undelivered).toBe(true)

      const logged = (await logStoredDay(await s.run(), 'en', { repos: s.f.repos, now: nyNow(IB_TODAY, '05:00') }))!
      expect(await sendIbOrders(s.notify(), s.f.repos.ibDayLogRepo, s.runId, logged, logged.plan, 'en')).toEqual({ delivery: 'telegram', recorded: 1 })
      expect((await s.detail('05:00')).undelivered).toBe(false)
    } finally {
      restore()
    }
  })

  test('a pending row swept to none at boot is sent again by the next pass', async () => {
    const s = await setup()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    await fixSent(s.f.repos, s.runId, IB_TODAY, '04:35') // the process died before the send: nobody sends this row
    expect(s.rows()).toEqual([['morning', 'pending']])
    expect(await s.pass('early', '04:40')).toEqual(ZERO) // a pending row is not undelivered yet

    expect(await s.f.repos.ibDayLogRepo.sweepPendingDelivery()).toBe(1)
    expect((await s.detail('05:00')).undelivered).toBe(true)
    expect(await s.pass('early', '05:00')).toEqual({ ...ZERO, sent: 1 })
    expect(s.rows()).toEqual([['morning', 'none'], ['resend', 'telegram']])
    expect(s.texts[0]).not.toContain(REPLACE)
  })

  test('an undelivered 04:30 message and a delivered settle at 10:00: no replace head, undelivered false, the 10:30 pass idle', async () => {
    const restore = silence()
    try {
      const s = await setup()
      s.net.failing = true
      await s.pass('early', '04:30')
      s.net.failing = false
      expect((await s.detail('10:00')).undelivered).toBe(true)

      await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
      const deps = { repos: s.f.repos, now: nyNow(IB_TODAY, '10:00'), notify: s.notify() }
      expect(await sendChangedOrders(await s.run(), 'en', deps)).toBe('telegram')
      expect(s.rows()).toEqual([['morning', 'none'], ['resend', 'telegram']])
      expect(s.texts).toHaveLength(1)
      expect(s.texts[0]).not.toContain(REPLACE)
      expect((await s.detail('10:00')).undelivered).toBe(false)
      expect(await s.pass('retry', '10:30')).toBe('idle')
    } finally {
      restore()
    }
  })

  test('a day whose send never happened is sent from the stored parts although the books moved', async () => {
    const restore = silence()
    try {
      const { f, deps, runId, sent, chats } = await holdingDay()
      chats.down = true
      expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
      expect(f.ib.logs.map((l) => [l.kind, l.delivery])).toEqual([['morning', 'none']])
      const firstText = f.notifications.at(-1)!.text
      await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
      chats.down = false
      expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 1 })
      // the stored orders first, then the plain notice that the books moved since
      expect(sent.at(-2)).toBe(firstText)
      expect(sent.at(-1)).toContain('no longer match the books')
      expect(f.ib.plans).toHaveLength(2)
    } finally {
      restore()
    }
  })

  test.each(['a pending split', 'a calendar entry'])('the retry waits while the ticker has %s; the owner\'s own Resend does not', async (what) => {
    const restore = silence()
    try {
      const { f, deps, run, plans, chats } = await holdingDay()
      chats.down = true
      await runIbMorning(deps, { kind: 'early' })
      const firstText = f.notifications.at(-1)!.text
      chats.down = false
      if (what === 'a pending split') {
        await f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false }])
      } else f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
      expect(await logStoredDay(run, 'en', plans, { undeliveredOnly: true })).toBeNull()
      expect(f.ib.logs).toHaveLength(1)
      expect((await logStoredDay(run, 'en', plans))!.chunks).toEqual([firstText])
    } finally {
      restore()
    }
  })
})
