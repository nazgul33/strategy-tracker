import { describe, expect, spyOn, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { createApp } from '../src/http/app'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, silence, priceOfToday } from './ib-day-fixture'
import { AT_09_40, waiting, type Setup } from './ib-expected-split-fixture'
import { json, loginAs, makeDeps } from './http-fakes'

const PRE = 1_010_000n
const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)

// A run on TQQQ skipped split-expected this morning (its entry open, its day hold written), behind the HTTP app at 09:40 New York.
async function skippedRun() {
  const s = await waiting({ premarket: PRE })
  expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
  const app = createApp({ ...makeDeps(s.f), today: () => IB_TODAY, now: AT_09_40, fetchPriceOfToday: async (_t, d) => priceOfToday(PRE, d) })
  const headers = await loginAs(app)
  const decide = (id: number, action: string) =>
    app.request(`/api/split-calendar/${id}/decision`, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify({ action }) })
  const entry = (ticker = 'TQQQ') => s.f.cal.rows.find((r) => r.ticker === ticker)!
  // how often the sender looked at a run's day: only it reads the day log of an active run for the day's sent row
  const lookups = { n: 0 }
  const latest = s.f.repos.ibDayLogRepo.latestForDate.bind(s.f.repos.ibDayLogRepo)
  s.f.repos.ibDayLogRepo.latestForDate = async (...a: Parameters<typeof latest>) => { lookups.n += 1; return latest(...a) }
  return { s, decide, entry, lookups }
}

describe('dismissing an expected split', () => {
  test('sends the waiting run of its ticker and answers { ok: true }', async () => {
    const restore = silence()
    try {
      const t = await skippedRun()
      expect(kinds(t.s)).toEqual(['skipped'])
      expect(t.s.f.ib.holds).toHaveLength(1)
      const res = await t.decide(t.entry().id, 'dismiss')
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
      expect(t.entry().dismissedAt).not.toBeNull()
      expect(kinds(t.s)).toEqual(['skipped', 'morning'])
      expect(t.s.f.ib.holds).toEqual([])
      expect(t.s.f.sent).toHaveLength(1)
      expect(t.s.f.sent[0]!.text).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(t.s.f.sent[0]!.chatId).toBe('42')
    } finally {
      restore()
    }
  })

  test("an entry of another ticker sends nothing, though the run's own entry is gone", async () => {
    const restore = silence()
    try {
      const t = await skippedRun()
      const [other] = t.s.f.cal.seed([{ ticker: 'SOXL', effectiveOn: IB_TODAY as ISODate }])
      await t.s.f.repos.splitCalendarRepo.dismiss(t.entry().id) // the run no longer waits for a calendar entry, but nobody has told the sender
      const res = await t.decide(other!.id, 'dismiss')
      expect(res.status).toBe(200)
      expect(kinds(t.s)).toEqual(['skipped'])
      expect(t.s.f.sent).toEqual([])
      expect(t.s.f.ib.holds).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a sender that fails still answers 200 { ok: true }, the dismissal stored, and the sender logs its own line', async () => {
    const restore = silence()
    try {
      const t = await skippedRun()
      const error = spyOn(console, 'error')
      t.s.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
      const res = await t.decide(t.entry().id, 'dismiss')
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
      expect(t.entry().dismissedAt).not.toBeNull()
      expect(error.mock.calls.filter((c) => c[0] === 'ib orders after a dismissal failed:')).toEqual([['ib orders after a dismissal failed:', 'TQQQ', 'Error: db down']])
      expect(kinds(t.s)).toEqual(['skipped'])
      expect(t.s.f.sent).toEqual([])
    } finally {
      restore()
    }
  })

  test('with a second open entry still blocking, nothing is sent and the skip and the hold stay', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: PRE })
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-02' as ISODate }])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
      const app = createApp({ ...makeDeps(s.f), today: () => IB_TODAY, now: AT_09_40, fetchPriceOfToday: async (_t, d) => priceOfToday(PRE, d) })
      const headers = await loginAs(app)
      const today = s.f.cal.rows.find((r) => r.effectiveOn === IB_TODAY)!
      const res = await app.request(`/api/split-calendar/${today.id}/decision`, { method: 'POST', headers: { ...json, ...headers }, body: '{"action":"dismiss"}' })
      expect(res.status).toBe(200)
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.f.sent).toEqual([])
    } finally {
      restore()
    }
  })

  test('a paused run is sent nothing, its skip and hold stay', async () => {
    const restore = silence()
    try {
      const t = await skippedRun()
      await t.s.f.repos.ibRunRepo.updateStatus(t.s.runId, 'paused', null)
      expect((await t.decide(t.entry().id, 'dismiss')).status).toBe(200)
      expect(kinds(t.s)).toEqual(['skipped'])
      expect(t.s.f.ib.holds).toHaveLength(1)
      expect(t.s.f.sent).toEqual([])
    } finally {
      restore()
    }
  })

  test('restore, watch and ack never ask the sender', async () => {
    const restore = silence()
    try {
      const t = await skippedRun()
      t.s.f.settings.barTickers = 'TQQQ'
      await t.s.f.bars.priceBarRepo.tickers.ensure('TQQQ', 'owner')
      t.s.f.bars.tickerRows.get('TQQQ')!.createdAt = Date.parse('2026-11-20T17:00:00Z')

      // ack: the entry's day is recorded with another ratio
      const e = t.entry()
      t.s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: IB_TODAY as ISODate, numerator: 3, denominator: 1, source: 'provider', recordedAt: 'x' })
      expect((await t.decide(e.id, 'ack')).status).toBe(200)

      // watch: an older entry nobody saw a split for
      const [old] = t.s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-01' as ISODate }])
      expect((await t.decide(old!.id, 'watch')).status).toBe(200)

      // restore: a dismissed entry
      const [gone] = t.s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-03' as ISODate, dismissedAt: 1 }])
      expect((await t.decide(gone!.id, 'restore')).status).toBe(200)

      expect(gone!.dismissedAt).toBeNull()
      expect(t.lookups.n).toBe(0)
      expect(t.s.f.sent).toEqual([])
      expect(kinds(t.s)).toEqual(['skipped'])

      // a dismissal does ask it
      expect((await t.decide(old!.id, 'dismiss')).status).toBe(200)
      expect(t.lookups.n).toBeGreaterThan(0)
    } finally {
      restore()
    }
  })
})
