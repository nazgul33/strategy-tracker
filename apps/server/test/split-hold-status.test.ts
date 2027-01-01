import { describe, expect, test } from 'bun:test'
import { splitHoldStatusLines } from '../src/wire/split-hold-status'
import { answerSplit } from '../src/domain/run-split-answer'
import { AT, DAY, TODAY, mrWorld, vrWorld } from './run-split-answer-fixture'
import { logged } from './split-notice-fixture'

describe('splitHoldStatusLines', () => {
  test('a held MR run and a held VR run each get a line, MR first', async () => {
    const m = await mrWorld()
    const lines = await splitHoldStatusLines(m.f.repos, TODAY, 'en')
    expect(lines).toEqual([`MR run #${m.runId} "mr" (SOXL): held for the split of ${DAY}.`])
    const v = await vrWorld()
    expect(await splitHoldStatusLines(v.f.repos, TODAY, 'ko')).toEqual([`VR 런 #${v.runId} "vr" (SOXL): ${DAY} 분할로 보류 중.`])
  })

  test('an answered run, a closed run and a day before the split have none', async () => {
    const m = await mrWorld()
    expect(await splitHoldStatusLines(m.f.repos, '2026-12-07', 'en')).toEqual([])
    m.f.runs.find((r) => r.id === m.runId)!.status = 'closed'
    expect(await splitHoldStatusLines(m.f.repos, TODAY, 'en')).toEqual([])
    m.f.runs.find((r) => r.id === m.runId)!.status = 'paused'
    expect(await splitHoldStatusLines(m.f.repos, TODAY, 'en')).toHaveLength(1)
    await answerSplit(m.f.repos, { ...m.ref, status: 'paused' }, { effectiveOn: DAY, kind: 'none', sharesBefore: 45 }, TODAY, AT)
    expect(await splitHoldStatusLines(m.f.repos, TODAY, 'en')).toEqual([])
  })

  test('a run whose hold cannot be read is logged and left out; the others are still named', async () => {
    const m = await mrWorld()
    const real = m.f.repos.runSplitRepo.listForRun
    m.f.repos.runSplitRepo.listForRun = async () => { throw new Error('db-down') }
    const errors = await logged(async () => { expect(await splitHoldStatusLines(m.f.repos, TODAY, 'en')).toEqual([]) })
    expect(errors).toEqual([['split hold status failed:', { runId: m.runId }, 'Error: db-down']])
    m.f.repos.runSplitRepo.listForRun = real
    expect(await splitHoldStatusLines(m.f.repos, TODAY, 'en')).toHaveLength(1)
  })
})
