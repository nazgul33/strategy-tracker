import { describe, expect, test } from 'bun:test'
import { resendIfChanged } from '../src/domain/ib/resend'
import { resendAfterCandles } from '../src/wire/ib-after-candles'
import { runIbMorning } from '../src/pipeline/ib-day'
import { createApp } from '../src/http/app'
import { json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, ibRunInput, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'
import { logStoredDay } from '../src/wire/ib-stored-send'
import { fixSent } from './ib-plan-fixture'

const NOW = nyNow(IB_TODAY, '10:00')
const BASE = NOW.at

/** A run on TQQQ since Monday with Monday's close and Tuesday's reference price stored, read on Tuesday at 10:00 with the clock `clock`. */
async function setup(clock: () => number) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
  const deps = { repos: f.repos, now: NOW, clock }
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const sentAts = async () => (await f.repos.ibDayLogRepo.listSent(runId, IB_TODAY)).map((r) => r.sentAt)
  return { f, runId, deps, run, sentAts }
}

describe('a resend row is stamped with the moment of its insert', () => {
  test('a clock that advances 5 seconds between the request and the insert stamps the later moment', async () => {
    const s = await setup(() => BASE + 5)
    const res = await resendIfChanged(await s.run(), 'en', s.deps)
    res!.turn.done()
    expect(await s.sentAts()).toEqual([BASE + 5])
  })

  test('without a clock the request\'s own moment is stamped', async () => {
    const s = await setup(() => BASE + 5)
    const res = await resendIfChanged(await s.run(), 'en', { repos: s.f.repos, now: NOW })
    res!.turn.done()
    expect(await s.sentAts()).toEqual([BASE])
  })

  test('a clock behind the day\'s newest row stamps the newest row\'s moment', async () => {
    let at = BASE + 100
    const s = await setup(() => at)
    const first = await resendIfChanged(await s.run(), 'en', s.deps)
    first!.turn.done()
    await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
    at = BASE + 10
    const res = await resendIfChanged(await s.run(), 'en', s.deps)
    res!.turn.done()
    expect(await s.sentAts()).toEqual([BASE + 100, BASE + 100])
  })

  test('two concurrent resends of one run give rows whose moments ascend with their ids', async () => {
    const readings = [BASE + 30, BASE + 20]
    const s = await setup(() => readings.shift()!)
    await fixSent(s.f.repos, s.runId, IB_TODAY, '10:00')
    const run = await s.run()
    const both = await Promise.all([logStoredDay(run, 'en', s.deps), logStoredDay(run, 'en', s.deps)])
    for (const logged of both) logged!.turn.done()
    const rows = await s.f.repos.ibDayLogRepo.listSent(s.runId, IB_TODAY)
    expect(rows.map((r) => r.sentAt)).toEqual([BASE, BASE + 30, BASE + 30])
    expect(rows[1]!.id).toBeLessThan(rows[2]!.id)
  })

  test('the HTTP resend route stamps the insert\'s moment, not the request\'s', async () => {
    const restore = silence()
    try {
      const first = Date.parse(`${IB_TODAY}T15:00:00Z`)
      const readings: number[] = []
      let ticking = false
      // A clock that moves 7 seconds a reading once the orders are asked for.
      const now = () => {
        if (!ticking) return new Date(first)
        const ms = first + 7000 * readings.length
        readings.push(ms / 1000)
        return new Date(ms)
      }
      const f = makeFakes()
      const app = createApp({ ...makeDeps(f), now, today: () => IB_TODAY })
      const auth = await loginAs(app)
      const id = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
      await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
      await ibFill(f, id, 'buy', 10, 100_000n, IB_PREV)
      await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
      await fixSent(f.repos, id, IB_TODAY, '04:30')
      ticking = true
      const res = await app.request(`/api/ib/runs/${id}/resend`, { method: 'POST', headers: { ...json, ...auth } })
      expect(res.status).toBe(200)
      const [, row] = await f.repos.ibDayLogRepo.listSent(id, IB_TODAY)
      expect(readings.length).toBeGreaterThan(1)
      expect(row!.sentAt).toBeGreaterThan(readings[0]!)
      expect(readings).toContain(row!.sentAt)
    } finally {
      restore()
    }
  })

  test('resendAfterCandles stamps the insert\'s moment, not the read\'s', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup()
      s.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`)
      await seedCloses(s.f, 'TQQQ', [[IB_PREV, 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 1 })
      await ibFill(s.f, s.runId, 'buy', 9, 100_000n, IB_PREV)
      const first = Date.parse(`${IB_TODAY}T15:00:00Z`) + 1000
      const readings: number[] = []
      let n = 0
      s.deps.now = () => { const ms = first + 7000 * n++; readings.push(ms / 1000); return new Date(ms) }
      expect(await resendAfterCandles(s.deps, { TQQQ: [IB_PREV] })).toBe(1)
      const rows = await s.f.repos.ibDayLogRepo.listSent(s.runId, IB_TODAY)
      expect(rows).toHaveLength(2)
      expect(rows[1]!.sentAt).toBeGreaterThan(readings[0]!)
      expect(readings).toContain(rows[1]!.sentAt)
    } finally {
      restore()
    }
  })
})
