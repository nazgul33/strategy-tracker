import { describe, test, expect } from 'bun:test'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'
import { insertResend } from './ib-plan-fixture'

/** Cycle 1 holds 10 shares and the orders sent on 12-07 sell them at that day's close: the run waits to be settled. */
async function assumedSoldOut() {
  const s = await ibDaySetup({ now: () => new Date(nyNow(IB_TODAY, '07:00').at * 1000) }, { premarket: 1_101_000n })
  s.f.ib.cycles[0]!.startDate = '2026-12-02'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])
  return s
}

describe('the IB 07:00 pass: a settle that came in between the plan and the skip', () => {
  test('a press queued behind the plan settles first: the skip replans and sends the next cycle\'s orders', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      // The press arrives while the pass holds the run's lock for its plan: it is queued behind it, and the skip's own lock behind the press.
      let press: Promise<unknown> | null = null
      const forDates = s.f.repos.ibDayPlanRepo.forDates.bind(s.f.repos.ibDayPlanRepo)
      let calls = 0
      s.f.repos.ibDayPlanRepo.forDates = async (runId, dates) => {
        // The looks for the day's parts: the served check, the pass's first look, the one under the plan's lock (the third), the one under the skip's lock.
        if (++calls === 3) {
          const run = (await s.f.repos.ibRunRepo.get(s.runId))!
          press = settleAsAssumed(run, IB_PREV, { repos: s.f.repos, now: nyNow(IB_TODAY, '07:00') }, { acceptCycleEnd: true })
        }
        return forDates(runId, dates)
      }
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(press).not.toBeNull()
      expect(await press).toMatchObject({ days: [{ date: IB_PREV, fills: 1 }] })
      expect(s.f.ib.cycles).toHaveLength(2)
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate, JSON.parse(l.stateJson).cycleSeq])).toEqual([['morning', IB_PREV, 1], ['morning', IB_TODAY, 2]])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('Buy ')
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('a sent row for today (a resend after a press) also stops the skip', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      const forDates = s.f.repos.ibDayPlanRepo.forDates.bind(s.f.repos.ibDayPlanRepo)
      let calls = 0
      s.f.repos.ibDayPlanRepo.forDates = async (runId, dates) => {
        // After the plan and before the skip's lock (its look for the day's parts is the fourth): today's orders went out meanwhile.
        if (++calls === 4) await insertResend(s.f.repos, runId)
        return forDates(runId, dates)
      }
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      // No skipped row and no orders. The books still wait to be settled, so the pass ends with the plain notice about the sent day.
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['morning', IB_PREV], ['resend', IB_TODAY], ['changed', IB_TODAY]])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('no longer match the books')
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })
})
