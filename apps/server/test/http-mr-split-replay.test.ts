import { describe, expect, test } from 'bun:test'
import { ageState } from '@st/strategies'
import { answerAuto, findSplitRun } from '../src/domain/run-split-answer'
import { loadSplitHold } from '../src/domain/run-split-hold'
import { createRun } from './http-fakes'
import { DAY, TODAY, world } from './run-split-answer-fixture'

// Replaying a history nobody edited: every write goes through the routes, then "Update" (recalc) rebuilds the run from its fills and answers.
// The fixture holds the run for the calendar's 1-for-10 of DAY, with the last close 5.00 (50.00 in the new terms).
async function mr() {
  const w = await world()
  const runId = await createRun(w.app, w.auth, { name: 'mr', ticker: 'SOXL', costPpm: 0, poolCents: 1_000_000 })
  const post = async (path: string, body?: unknown) => {
    const res = await w.call('POST', path, body)
    expect({ path, body: res.body, ok: res.status < 300 }).toMatchObject({ ok: true })
    return res.body
  }
  const fill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) =>
    post(`/mr/runs/${runId}/fills`, { side, shares, price, fee: '0.00', filledOn })
  // "Confirm" as the page does it: with the cash in lieu it shows
  const confirm = async () => {
    const { hold, prefill } = (await w.call('GET', `/runs/${runId}/split`)).body
    await post(`/runs/${runId}/split-answers`, { effectiveOn: hold.effectiveOn, kind: 'confirmed', sharesBefore: prefill.sharesBefore, cashInLieuCents: prefill.cashInLieuCents })
  }
  // the stored state aged as a rebuild ages it
  const stored = async () => ageState(await w.f.repos.bucketRepo.loadState(runId), TODAY)
  const recalcKeeps = async () => {
    const before = await stored()
    const ledger = w.f.ledger.length
    const res = await post(`/mr/runs/${runId}/recalc`)
    expect(res.deltaCents).toBe(0)
    expect(await stored()).toEqual(before)
    expect(w.f.ledger).toHaveLength(ledger)
    return before
  }
  return { ...w, runId, post, fill, confirm, stored, recalcKeeps }
}

const shares = (s: { buckets: { shares: number }[] }) => s.buckets.reduce((sum, b) => sum + b.shares, 0)

describe('a recalculation after a split answer rebuilds the stored state', () => {
  test('a confirmed answer that left no whole share', async () => {
    const w = await mr()
    await w.fill('buy', 5, '100.00', '2026-12-07')
    await w.confirm()
    expect(shares(await w.stored())).toBe(0)
    const state = await w.recalcKeeps()
    expect(state.cashCents).toBe(1_000_000 - 50_000 + 2500)
    expect(state.closed).toHaveLength(1)
    await w.fill('buy', 2, '50.00', '2026-12-09')
    await w.recalcKeeps()
  })

  test('an edited answer', async () => {
    const w = await mr()
    for (const day of ['2026-12-03', '2026-12-04', '2026-12-07']) await w.fill('buy', 15, '100.00', day)
    await w.post(`/runs/${w.runId}/split-answers`, { effectiveOn: DAY, kind: 'edited', sharesBefore: 45, sharesAfter: 3, cashInLieuCents: 1234 })
    await w.fill('buy', 2, '50.00', '2026-12-09')
    expect(shares(await w.recalcKeeps())).toBe(5)
  })

  test('a none answer, with a fill dated before the split booked after it', async () => {
    const w = await mr()
    await w.fill('buy', 15, '100.00', '2026-12-04')
    await w.post(`/runs/${w.runId}/split-answers`, { effectiveOn: DAY, kind: 'none', sharesBefore: 15 })
    await w.fill('buy', 4, '100.00', '2026-12-07')
    await w.fill('sell', 15, '110.00', '2026-12-09')
    expect(shares(await w.recalcKeeps())).toBe(4)
  })

  test('an auto answer, for a run that sold everything before the split', async () => {
    const w = await mr()
    await w.fill('buy', 5, '100.00', '2026-12-03')
    await w.fill('sell', 5, '110.00', '2026-12-04')
    const ref = (await findSplitRun(w.f.repos, w.runId))!
    const { hold } = await loadSplitHold(w.f.repos, ref, TODAY)
    expect(await answerAuto(w.f.repos, ref, hold!, TODAY)).toMatchObject({ kind: 'auto', sharesBefore: 0 })
    await w.fill('buy', 3, '50.00', '2026-12-09')
    expect(shares(await w.recalcKeeps())).toBe(3)
  })

  test('two answers in a row, the first leaving no whole share', async () => {
    const w = await mr()
    w.f.cal.seed([{ ticker: 'SOXL', effectiveOn: '2026-12-01', numerator: 1, denominator: 10 }])
    await w.fill('buy', 5, '100.00', '2026-11-30')
    await w.confirm()
    await w.fill('buy', 25, '50.00', '2026-12-02')
    await w.confirm()
    await w.fill('buy', 1, '50.00', '2026-12-09')
    const state = await w.recalcKeeps()
    expect(shares(state)).toBe(3)
    expect(state.closed).toHaveLength(1)
  })
})
