import { describe, test, expect } from 'bun:test'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'

/** Cycle 1 holds 10 shares and the orders sent on 12-07 sell them at that day's close: the run waits to be settled. */
async function assumedSoldOut() {
  const s = await ibDaySetup()
  s.f.ib.cycles[0]!.startDate = '2026-12-02'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])
  return s
}

describe('the IB 07:00 pass: a settle that came in between the plan and the skip', () => {
  test('a press queued behind the plan settles first: the skip logs nothing and sends nothing', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      // The press arrives while the pass holds the run's lock for its plan: it is queued behind it, and the skip's own lock behind the press.
      let press: Promise<unknown> | null = null
      const latestForDate = s.f.repos.ibDayLogRepo.latestForDate.bind(s.f.repos.ibDayLogRepo)
      let calls = 0
      s.f.repos.ibDayLogRepo.latestForDate = async (runId, tradeDate, kinds) => {
        // The second look for a sent row is the one under the plan's lock.
        if (kinds.includes('morning') && ++calls === 2) {
          const run = (await s.f.repos.ibRunRepo.get(s.runId))!
          press = settleAsAssumed(run, IB_PREV, { repos: s.f.repos, now: { today: IB_TODAY, time: '07:00' } }, { acceptCycleEnd: true })
        }
        return latestForDate(runId, tradeDate, kinds)
      }
      expect(await runIbMorning(s.deps, { last: true })).toEqual({ sent: 0, paused: 0, skipped: 0, failed: 0 })
      expect(press).not.toBeNull()
      expect(await press).toMatchObject({ days: [{ date: IB_PREV, fills: 1 }] })
      expect(s.f.ib.cycles).toHaveLength(2)
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['morning', IB_PREV]])
      expect(s.sent).toEqual([])
      expect(s.f.notifications).toEqual([])
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('the same pass without a press still skips the day', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      expect(await runIbMorning(s.deps, { last: true })).toEqual({ sent: 0, paused: 0, skipped: 1, failed: 0 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['morning', IB_PREV], ['skipped', IB_TODAY]])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a sent row for today (a resend after a press) also stops the skip', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      const latestForDate = s.f.repos.ibDayLogRepo.latestForDate.bind(s.f.repos.ibDayLogRepo)
      let calls = 0
      s.f.repos.ibDayLogRepo.latestForDate = async (runId, tradeDate, kinds) => {
        // After the plan and before the skip's lock: the owner's press logged a resend row for today.
        if (kinds.includes('skipped') && ++calls === 1) {
          await s.f.repos.ibDayLogRepo.insert({ runId, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
        }
        return latestForDate(runId, tradeDate, kinds)
      }
      expect(await runIbMorning(s.deps, { last: true })).toEqual({ sent: 0, paused: 0, skipped: 0, failed: 0 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['morning', IB_PREV], ['resend', IB_TODAY]])
      expect(s.sent).toEqual([])
    } finally {
      restore()
    }
  })
})
