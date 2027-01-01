import { describe, expect, test } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { makeSplitHoldStart } from '../src/pipeline/split-hold-jobs'
import type { RecordedContext } from '../src/market/splits'
import { SPLIT_DAY, mondayAt, setup } from './split-hold-jobs-fixture'
import { buy } from './vr-day-fixture'

const SPLIT = { ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10 }
const QUIET: RecordedContext = { replacedOwner: false, refreshed: true, announce: false, alone: false, older: [], amendedFrom: null }

describe('the recorder step of a recorded split', () => {
  test('a quietly recorded split still asks every MR and VR run on the ticker, active or paused', async () => {
    const w = await setup({ mr: [10, 10], paused: [1], vr: true, calendar: false })
    await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.asked()).toHaveLength(3)
    await makeSplitHoldStart(w.deps)(SPLIT, { ...QUIET, announce: true })
    expect(w.asked()).toHaveLength(3)
  })

  test('a run that holds no shares is answered by itself in the recorder step, a holding one is asked', async () => {
    const w = await setup({ mr: [0, 10], calendar: false, now: mondayAt('15:00') })
    const [empty] = w.mrIds as [number, number]
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[empty, 'auto']])
    expect(w.asked()).toHaveLength(1)
  })

  test('another ticker and a closed run are not asked; a run that holds nothing answers by itself', async () => {
    const w = await setup({ mr: [10, 0], calendar: false })
    await w.f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'a', poolCents: 1, costPpm: 0, initialRunState: (await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)) })
    w.f.runs[0]!.status = 'closed'
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.asked()).toEqual([])
    expect(w.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[w.mrIds[1], 'auto']])
  })

  test('the morning job and the recorder step racing send one question', async () => {
    const w = await setup({ mr: [10], calendar: false })
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await Promise.all([runMorningPipeline(w.deps), makeSplitHoldStart(w.deps)(SPLIT, QUIET)])
    expect(w.asked()).toHaveLength(1)
    expect(w.f.notifications.filter((n) => n.text.includes('is held until you answer'))).toHaveLength(1)
  })

  test('a step that fails for one run goes on with the others', async () => {
    const w = await setup({ mr: [10, 10], calendar: false })
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    const list = w.f.repos.runSplitRepo.listForRun
    w.f.repos.runSplitRepo.listForRun = async (id) => { if (id === w.mrIds[0]) throw new Error('db-down'); return list(id) }
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.asked()).toHaveLength(1)
  })
})
