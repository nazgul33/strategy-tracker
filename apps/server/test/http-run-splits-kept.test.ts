// `cycleKept` on the answer of POST /api/runs/:id/split-answers: a VR cycle's V, band and Pool stay from the old count.
import { describe, expect, spyOn, test } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { DAY, vrWorld } from './run-split-answer-fixture'

const confirm = { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 45, cashInLieuCents: 2500 }

describe('cycleKept', () => {
  /** "No split", then the provider records the split, with a VR cycle that started on `startDate`; then the shares are confirmed. */
  async function recordedAfterNone(v: Awaited<ReturnType<typeof vrWorld>>, startDate: string | null, openedAfterNone = true) {
    const none = (await v.call('POST', `/runs/${v.runId}/split-answers`, { ...confirm, kind: 'none' })).body.answer
    v.f.priceSplits.push({ ticker: 'SOXL', effectiveOn: DAY, numerator: 1, denominator: 10, source: 'provider', recordedAt: '2027-01-01 00:00:00' })
    if (startDate !== null) {
      await v.f.repos.vrCycleRepo.open({
        runId: v.runId, seq: 1, scheduledStart: startDate, startDate, vCents: 1_000_000, bandMinCents: 850_000, bandMaxCents: 1_150_000, openShares: 45,
        openPoolCents: 1_000_000, buyBudgetCents: 500_000, buyLot: 1, sellLot: 1, prevClose: null, evalCents: null, poolBeforeCents: null,
        ...DEFAULT_VR_SETTINGS, depositCents: 0, vKept: false, openFillId: 0,
      }, null)
      v.f.vr.cycles.at(-1)!.createdAt = openedAfterNone ? none.createdAt : '2000-01-01 00:00:00'
    }
    // the provider's record puts the stored close in the new terms: half a share at 5.00 in lieu
    return v.call('POST', `/runs/${v.runId}/split-answers`, { ...confirm, cashInLieuCents: 250 })
  }

  test('a VR answer that replaces a "no split" under a cycle of the split\'s day says cycleKept', async () => {
    const res = await recordedAfterNone(await vrWorld(), DAY)
    expect(res.status).toBe(201)
    expect(Object.keys(res.body).sort()).toEqual(['answer', 'cycleKept', 'today'])
    expect(res.body.cycleKept).toBe(true)
  })

  test.each([['a cycle from before the split', '2026-12-01'], ['no cycle', null]] as const)('%s: no cycleKept', async (_name, startDate) => {
    const res = await recordedAfterNone(await vrWorld(), startDate)
    expect(res.status).toBe(201)
    expect(Object.keys(res.body).sort()).toEqual(['answer', 'today'])
  })

  test('a cycle opened before the "no split": no cycleKept', async () => {
    const res = await recordedAfterNone(await vrWorld(), DAY, false)
    expect(res.status).toBe(201)
    expect(Object.keys(res.body).sort()).toEqual(['answer', 'today'])
  })

  test('a cycle that cannot be read is logged, and the stored answer is answered', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const v = await vrWorld()
      v.f.repos.vrCycleRepo.latest = async () => { throw new Error('boom') }
      const res = await recordedAfterNone(v, null)
      expect(res.status).toBe(201)
      expect(res.body.cycleKept).toBeUndefined()
      expect(log).toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })
})
