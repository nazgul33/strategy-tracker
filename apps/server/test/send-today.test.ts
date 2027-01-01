import { describe, expect, spyOn, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { sendToday } from '../src/pipeline/send-today'
import { silence } from './ib-day-fixture'
import { AT_09_40, waiting } from './ib-expected-split-fixture'
import { mondayAt, setup } from './split-hold-jobs-fixture'
import { buy, cycle1, openCycle } from './vr-day-fixture'

describe('sendToday', () => {
  test('plans and sends the orders of a mean reversion run', async () => {
    const w = await setup({ mr: [10], calendar: false, now: mondayAt('15:00') })
    expect(await sendToday(w.deps, w.mrIds[0]!)).toEqual({ kind: 'sent', same: false })
    expect(w.f.orders.map((o) => o.status)).toEqual(['open', 'open'])
    expect(w.sent).toHaveLength(1)
  })

  test('sends the ladder of a value rebalancing run', async () => {
    const w = await setup({ vr: true, calendar: false, now: mondayAt('15:00') })
    await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
    await openCycle(w.f, cycle1(w.vrId, { scheduledStart: '2026-12-01', startDate: '2026-12-01' }))
    expect(await sendToday(w.deps, w.vrId)).toEqual({ kind: 'sent', same: false })
    expect(w.sent[0]).toContain('VR cycle 1')
  })

  test('sends the waiting orders of an infinite buying run once', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: 1_010_000n })
      await runIbMorning(s.deps, { kind: 'retry' })
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      s.deps.now = AT_09_40
      expect(await sendToday(s.deps, s.runId)).toEqual({ kind: 'sent', same: false })
      expect(s.f.ib.plans.map((p) => p.part)).toEqual(['limit', 'close'])
      expect(await sendToday(s.deps, s.runId)).toEqual({ kind: 'none', why: 'nothing-due' })
    } finally {
      restore()
    }
  })

  test('an unknown run is inactive', async () => {
    const w = await setup({ calendar: false })
    expect(await sendToday(w.deps, 424242)).toEqual({ kind: 'none', why: 'inactive' })
    expect(w.sent).toEqual([])
  })

  test('a throw is failed, and logged', async () => {
    const w = await setup({ mr: [10], calendar: false, now: mondayAt('15:00') })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      w.f.repos.orderRepo.listForRun = async () => { throw new Error('db-down') }
      expect(await sendToday(w.deps, w.mrIds[0]!)).toEqual({ kind: 'none', why: 'failed' })
      expect(errors).toHaveBeenCalled()
    } finally {
      errors.mockRestore()
    }
  })
})
