import { describe, test, expect } from 'bun:test'
import { makeRunSplitFake } from './run-split-fakes'
import type { NewRunSplitAnswer } from '../src/domain/repo-types'

const answer = (over: Partial<NewRunSplitAnswer> = {}): NewRunSplitAnswer => ({
  runId: 1, ticker: 'SOXL', effectiveOn: '2027-03-14', numerator: 1, denominator: 10, kind: 'confirmed',
  sharesAfter: 4, cashInLieuCents: 1240, sharesBefore: 45, stateBefore: null, ...over,
})

describe('run split fake', () => {
  test('insert then listForRun is sorted by day and then id, per run', async () => {
    const { runSplitRepo } = makeRunSplitFake(() => 5_000)
    const late = await runSplitRepo.insert(answer({ effectiveOn: '2027-06-01' }))
    const early = await runSplitRepo.insert(answer({ effectiveOn: '2027-03-14' }))
    await runSplitRepo.insert(answer({ runId: 2 }))
    const rows = await runSplitRepo.listForRun(1)
    expect(rows.map((r) => r.id)).toEqual([early, late])
    expect(rows[0]).toMatchObject({ runId: 1, sharesAfter: 4, cashInLieuCents: 1240, createdAtMs: 5_000 })
    expect(typeof rows[0]!.createdAt).toBe('string')
    expect(await runSplitRepo.listForRun(3)).toEqual([])
  })

  test('a second answer for the same run and day throws split-answered', async () => {
    const { runSplitRepo, answers } = makeRunSplitFake()
    await runSplitRepo.insert(answer())
    const err = await runSplitRepo.insert(answer({ kind: 'none', sharesAfter: null })).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'DomainError', kind: 'split-answered' })
    expect(answers).toHaveLength(1)
    await runSplitRepo.insert(answer({ runId: 2 }))
    await runSplitRepo.insert(answer({ effectiveOn: '2027-04-01' }))
    expect(answers).toHaveLength(3)
  })

  test('remove is true once and false after, and only for the run', async () => {
    const { runSplitRepo } = makeRunSplitFake()
    const id = await runSplitRepo.insert(answer())
    expect(await runSplitRepo.remove(2, id)).toBe(false)
    expect(await runSplitRepo.remove(1, id)).toBe(true)
    expect(await runSplitRepo.remove(1, id)).toBe(false)
    expect(await runSplitRepo.listForRun(1)).toEqual([])
  })

  test('asked and markAsked are per run and day, and markAsked is idempotent', async () => {
    const { runSplitRepo, asks } = makeRunSplitFake()
    expect(await runSplitRepo.asked(1, '2027-03-14')).toBe(false)
    await runSplitRepo.markAsked(1, '2027-03-14')
    await runSplitRepo.markAsked(1, '2027-03-14')
    expect(asks.size).toBe(1)
    expect(await runSplitRepo.asked(1, '2027-03-14')).toBe(true)
    expect(await runSplitRepo.asked(2, '2027-03-14')).toBe(false)
    expect(await runSplitRepo.asked(1, '2027-03-15')).toBe(false)
  })
})
