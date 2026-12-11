import { describe, expect, test } from 'bun:test'
import { findSplitRun } from '../src/domain/run-split-answer'
import { holdStep } from '../src/pipeline/split-hold-step'
import { SPLIT_DAY, setup } from './split-hold-jobs-fixture'

describe('holdStep', () => {
  test('a run held with shares is asked once and still held', async () => {
    const w = await setup({ mr: [10] })
    const run = (await findSplitRun(w.f.repos, w.mrIds[0]!))!
    const step = await holdStep(w.deps, run, SPLIT_DAY)
    expect(step.hold).toMatchObject({ effectiveOn: SPLIT_DAY })
    expect(w.asked()).toHaveLength(1)
  })

  test('an answer that lands while the step is looking for an auto answer ends the hold: no stale hold, no question', async () => {
    const w = await setup({ mr: [10] })
    const run = (await findSplitRun(w.f.repos, w.mrIds[0]!))!
    const list = w.f.repos.runSplitRepo.listForRun
    let reads = 0
    // the first read is the step's own; the owner answers before the second, which `answerAuto` makes under the run lock
    w.f.repos.runSplitRepo.listForRun = async (id) => {
      if (++reads === 2) {
        await w.f.runSplits.runSplitRepo.insert({
          runId: id, ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 1, cashInLieuCents: 0, sharesBefore: 10, stateBefore: null,
        })
      }
      return list(id)
    }
    const step = await holdStep(w.deps, run, SPLIT_DAY)
    expect(step.hold).toBeNull()
    expect(step.answers.map((a) => a.kind)).toEqual(['confirmed'])
    expect(step.auto).toBeUndefined()
    expect(w.asked()).toEqual([])
  })
})
