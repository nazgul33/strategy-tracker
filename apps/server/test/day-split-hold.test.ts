import { describe, expect, test } from 'bun:test'
import { answerSplit, findSplitRun } from '../src/domain/run-split-answer'
import { runMorningPipeline } from '../src/pipeline/day'
import { OLD_CLOSE, SPLIT_DAY, setup, type World } from './split-hold-jobs-fixture'

const answer = (w: World, runId: number) => w.f.runSplits.runSplitRepo.insert({
  runId, ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 1, cashInLieuCents: 0, sharesBefore: 10, stateBefore: null,
})
const statusOf = (w: World) => w.f.runs.map((r) => [r.status, r.pauseCause])

describe('the MR morning plan around a split', () => {
  test('a run on the split is paused: no order, no question and no held line, that morning and the next', async () => {
    const w = await setup({ mr: [10] })
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(statusOf(w)).toEqual([['paused', 'split']])
    w.deps.today = () => '2026-12-08'
    w.deps.fetchLastClose = async () => ({ date: SPLIT_DAY, close: 50_000n })
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.f.orders).toEqual([])
    expect(w.sent.filter((s) => s.includes('is held'))).toEqual([])
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(2)
  })

  test('the paused run is planned only after the answer', async () => {
    const w = await setup({ mr: [10] })
    await runMorningPipeline(w.deps)
    const run = (await findSplitRun(w.f.repos, w.mrIds[0]!))!
    await answerSplit(w.f.repos, run, { effectiveOn: SPLIT_DAY, kind: 'confirmed', sharesBefore: 10 }, w.deps.today(), 0)
    expect(w.f.orders).toEqual([])
    await runMorningPipeline(w.deps)
    expect(w.f.orders.map((o) => o.status)).toEqual(['open', 'open'])
  })

  test('a run that holds no shares answers by itself, stays paused and plans nothing', async () => {
    const w = await setup({ mr: [0] })
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.f.runSplits.answers).toMatchObject([{ runId: w.mrIds[0], kind: 'auto', sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0 }])
    expect(statusOf(w)).toEqual([['paused', 'split']])
    expect(w.f.orders).toEqual([])
  })

  test('a calendar-only answer: the plan reads the close converted to the new terms (C9)', async () => {
    const answered = await setup({ mr: [10] })
    await answer(answered, answered.mrIds[0]!)
    await runMorningPipeline(answered.deps)
    const reference = await setup({ mr: [10], calendar: false, over: { fetchLastClose: async () => ({ date: OLD_CLOSE.date, close: 500_000n }) } })
    await runMorningPipeline(reference.deps)
    expect(answered.f.orders.map((o) => o.limitPrice)).toEqual(reference.f.orders.map((o) => o.limitPrice))
    expect(answered.f.orders.length).toBeGreaterThan(0)
  })

  test('once the provider recorded the split the stored closes are in the new terms and nothing is converted', async () => {
    const w = await setup({ mr: [10], calendar: false, over: { fetchLastClose: async () => ({ date: OLD_CLOSE.date, close: 500_000n }) } })
    w.f.priceSplits.push({ ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, source: 'provider', recordedAt: '' })
    await answer(w, w.mrIds[0]!)
    await runMorningPipeline(w.deps)
    const reference = await setup({ mr: [10], calendar: false, over: { fetchLastClose: async () => ({ date: OLD_CLOSE.date, close: 500_000n }) } })
    await runMorningPipeline(reference.deps)
    expect(w.f.orders.map((o) => o.limitPrice)).toEqual(reference.f.orders.map((o) => o.limitPrice))
  })

  test('an active and a paused run on the ticker are both stopped; the one he paused keeps no cause', async () => {
    const w = await setup({ mr: [10, 10], paused: [1] })
    await runMorningPipeline(w.deps)
    expect(statusOf(w)).toEqual([['paused', 'split'], ['paused', null]])
    expect((await w.f.repos.splitEventRepo.listOpen()).map((e) => e.runId)).toEqual(w.mrIds)
    expect(w.f.orders).toEqual([])
  })

  test('an answered run plans as before (no split line, the buckets aged once)', async () => {
    const w = await setup({ mr: [10] })
    await answer(w, w.mrIds[0]!)
    await runMorningPipeline(w.deps)
    expect(w.sent.some((s) => s.includes('is held'))).toBe(false)
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
    expect(w.f.orders.length).toBeGreaterThan(0)
  })
})
