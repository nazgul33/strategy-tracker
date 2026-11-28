import { describe, test, expect } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'

const snapshot = (s: Awaited<ReturnType<typeof ibDaySetup>>) =>
  JSON.stringify([s.f.ib.logs, s.f.ib.holds, s.f.ib.refs, s.f.ib.cycles, s.f.ib.runs, s.sent, s.f.notifications], (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

describe('the IB 04:30 job: retries', () => {
  test('a failing close fetch without last: the run fails, nothing is written or sent; a later pass sends the orders', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n]])
      const before = snapshot(s)
      expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 0, paused: 0, skipped: 0, failed: 1 })
      expect(snapshot(s)).toBe(before)
      expect(s.preCalls).toEqual([])

      s.deps.fetchLastClose = async () => ({ date: IB_PREV, close: 100_000n })
      expect(await runIbMorning(s.deps, { last: false })).toEqual({ sent: 1, paused: 0, skipped: 0, failed: 0 })
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('pre-market')
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
    } finally {
      restore()
    }
  })

  test('last: a failing fetch writes a no-data hold for today only, a skipped row and one no-orders message', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n]])
      expect(await runIbMorning(s.deps, { last: true })).toEqual({ sent: 0, paused: 0, skipped: 1, failed: 0 })
      expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'no-close', cycleSeq: 1 })
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('No orders')
      expect(s.sent[0]).toContain(IB_TODAY)
      expect(s.sent[0]).not.toContain('Buy ')
      expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: s.sent[0] })
      expect(s.f.ib.refs).toEqual([])
      expect(s.preCalls).toEqual([])
      expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'active', holdReason: null })
    } finally {
      restore()
    }
  })

  test('last: a second final pass the same morning writes and sends nothing more', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await runIbMorning(s.deps, { last: true })
      expect(await runIbMorning(s.deps, { last: true })).toEqual({ sent: 0, paused: 0, skipped: 0, failed: 0 })
      expect(s.f.ib.logs).toHaveLength(1)
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('Review Focus 3: the skipped day is not counted by the next trading day\'s replay', async () => {
    const restore = silence()
    try {
      // 19 shares at 105.00 put the run into reverse mode on 2026-12-08 (T 19.95 of 20).
      const withFill = async (close: 'throw' | undefined) => {
        const s = await ibDaySetup({}, { close })
        await ibFill(s.f, s.runId, 'buy', 19, 1_050_000n, IB_PREV)
        return s
      }
      const dayOf = async (s: Awaited<ReturnType<typeof ibDaySetup>>) => {
        const run = (await s.f.repos.ibRunRepo.get(s.runId))!
        return (await ensureCycle(run, s.f.repos, '2026-12-09')).morning
      }
      const control = await dayOf(await withFill(undefined))
      expect(control).toMatchObject({ mode: 'reverse', reverseDay: 2, reverseEnteredOn: IB_TODAY })

      const s = await withFill('throw')
      expect(await runIbMorning(s.deps, { last: true })).toEqual({ sent: 0, paused: 0, skipped: 1, failed: 0 })
      expect(await dayOf(s)).toMatchObject({ mode: 'reverse', reverseDay: 1, reverseEnteredOn: '2026-12-09' })
    } finally {
      restore()
    }
  })
})
