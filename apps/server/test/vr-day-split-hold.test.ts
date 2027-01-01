import { describe, expect, test } from 'bun:test'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { runMorningPipeline } from '../src/pipeline/day'
import { processVrRuns } from '../src/pipeline/vr-day'
import { resumeRun } from '../src/wire/run-resume'
import { openSplitEvents } from '../src/wire/split-events'
import { SPLIT_DAY, setup } from './split-hold-jobs-fixture'
import { buy, cycle1, openCycle } from './vr-day-fixture'

const OLD_VR_CLOSE = { date: '2026-12-04', close: 500_000n } // $50.00 in the old terms
const world = (over: Parameters<typeof setup>[0] = {}) => setup({ vr: true, calendar: true, ...over, over: { fetchLastClose: async () => OLD_VR_CLOSE, ...over.over } })
type World = Awaited<ReturnType<typeof world>>

async function holding(w: World) {
  await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
  await openCycle(w.f, cycle1(w.vrId))
}
const answer = (w: World, over = {}) => w.f.runSplits.runSplitRepo.insert({
  runId: w.vrId, ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 10, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null, ...over,
})
const pause = (w: World) => openSplitEvents(pauseDepsOf(w.deps), 'SOXL', async () => {})
const run = (w: World) => w.f.vr.runs.find((r) => r.id === w.vrId)!
const orders = (w: World) => w.sent.filter((s) => s.includes('VR cycle') || s.includes('VR buy instruction'))
const held = (w: World) => w.sent.filter((s) => s.includes('is held'))

describe('the VR cycle step around a split', () => {
  test('a run the split paused opens no cycle, and the job asks nothing and sends no held line', async () => {
    const w = await world()
    await holding(w)
    await pause(w)
    expect(run(w)).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    w.deps.today = () => '2026-12-08'
    await runMorningPipeline(w.deps)
    expect(w.f.vr.cycles).toHaveLength(1)
    expect([orders(w), held(w), w.asked()]).toEqual([[], [], []])
    expect(await w.f.repos.vrDayNoticeRepo.has(w.vrId, '2026-12-07', 'vr-split-held')).toBe(false)
  })

  test('a paused run never warns about a missing close', async () => {
    const w = await world({ over: { fetchLastClose: async () => { throw new Error('provider down') } } })
    await holding(w)
    await pause(w)
    expect(await processVrRuns(w.deps, w.deps.today())).toEqual({ completed: 0, failed: 0 })
    expect(w.sent).toEqual([])
  })

  test('after an answer the cycle opens from the new shares and the converted close, and the ladder is in the new lots', async () => {
    const w = await world()
    await holding(w)
    await answer(w)
    // the fakes stamp every cycle row 2026-11-15: the answer is dated before the cycle the job opens, as it is in the database
    w.f.runSplits.answers[0]!.createdAt = '2026-11-10 00:00:00'
    await runMorningPipeline(w.deps)
    expect(w.f.vr.cycles).toHaveLength(2)
    expect(w.f.vr.cycles[1]).toMatchObject({ seq: 2, openShares: 10, prevClose: 5_000_000n })
    const message = w.sent.find((s) => s.includes('VR cycle 2'))!
    expect(message).toContain('Shares: 10')
    expect(message).toContain('Last close: $500.00')
    expect(held(w)).toEqual([])
  })

  test('a run with no shares gets the buy instruction at the converted close once he has resumed it', async () => {
    const w = await world()
    await pause(w)
    expect(w.f.runSplits.answers).toMatchObject([{ runId: w.vrId, kind: 'auto', sharesAfter: 0, sharesBefore: 0 }])
    await runMorningPipeline(w.deps)
    expect(orders(w)).toEqual([])
    await resumeRun(pauseDepsOf(w.deps), w.vrId)
    await runMorningPipeline(w.deps)
    expect(orders(w)).toHaveLength(1)
    for (const part of ['VR buy instruction', 'Last close: $500.00', 'Buy 10 sh']) expect(orders(w)[0]).toContain(part)
  })

  test('a run he paused himself gets nothing from the job', async () => {
    const w = await world()
    await holding(w)
    run(w).status = 'paused'
    await processVrRuns(w.deps, w.deps.today())
    expect(w.sent).toEqual([])
    expect(w.f.vr.cycles).toHaveLength(1)
  })
})
