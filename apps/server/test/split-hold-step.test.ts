import { describe, expect, test } from 'bun:test'
import { emptyState } from '@st/core'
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

  // a second split on the next day; the owner answers the first while the step looks for an auto answer, so the re-read finds the newer hold
  const newerHold = async (mr: number[], sharesLeftByAnswer: boolean) => {
    const w = await setup({ mr })
    w.f.cal.seed([{ ticker: 'SOXL', effectiveOn: '2026-12-14', numerator: 1, denominator: 10 }])
    const run = (await findSplitRun(w.f.repos, w.mrIds[0]!))!
    const list = w.f.repos.runSplitRepo.listForRun
    let reads = 0
    w.f.repos.runSplitRepo.listForRun = async (id) => {
      if (++reads === 2) {
        await w.f.runSplits.runSplitRepo.insert({
          runId: id, ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 10, stateBefore: null,
        })
        if (!sharesLeftByAnswer) await w.f.repos.bucketRepo.saveState(id, emptyState(10))
      }
      return list(id)
    }
    const inserts: string[] = []
    const insert = w.f.repos.runSplitRepo.insert
    w.f.repos.runSplitRepo.insert = async (a) => { inserts.push(`${a.effectiveOn}:${a.kind}`); return insert(a) }
    return { w, run, inserts }
  }

  test('a re-read that finds a newer hold offers it to the auto answer once: a run with no shares answers it by itself, with no question', async () => {
    const { w, run, inserts } = await newerHold([10], false)
    const step = await holdStep(w.deps, run, '2026-12-14')
    expect(step.hold).toBeNull()
    expect(step.auto).toMatchObject({ kind: 'auto', effectiveOn: '2026-12-14' })
    expect(step.answers.map((a) => `${a.effectiveOn}:${a.kind}`)).toEqual([`${SPLIT_DAY}:confirmed`, '2026-12-14:auto'])
    expect(inserts).toEqual([`${SPLIT_DAY}:confirmed`, '2026-12-14:auto']) // the owner's answer, then one auto answer
    expect(w.asked()).toEqual([])
  })

  test('a newer hold the auto answer leaves to the owner is asked once, and the step goes no further', async () => {
    const { w, run, inserts } = await newerHold([10], true)
    const step = await holdStep(w.deps, run, '2026-12-14')
    expect(step.hold).toMatchObject({ effectiveOn: '2026-12-14' })
    expect(step.auto).toBeUndefined()
    expect(inserts).toEqual([`${SPLIT_DAY}:confirmed`]) // the owner's answer alone
    expect(w.asked()).toHaveLength(1)
  })
})
