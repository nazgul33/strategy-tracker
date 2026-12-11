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

  test('insertWithState writes the row and calls the write hook with the ledger row of the new id; a throwing hook leaves no row', async () => {
    const written: unknown[] = []
    let fail = false
    const { runSplitRepo, answers } = makeRunSplitFake(undefined, { async write(runId, state, entry) { if (fail) throw new Error('db-down'); written.push([runId, state.cashCents, entry]) } })
    const state = { buckets: [], cashCents: 7, closed: [], ages: {} }
    const id = await runSplitRepo.insertWithState(answer(), state, (answerId) => ({ runId: 1, kind: 'split', amountCents: 1240, ref: `{"answerId":${answerId}}` }))
    expect(written).toEqual([[1, 7, { runId: 1, kind: 'split', amountCents: 1240, ref: `{"answerId":${id}}` }]])
    fail = true
    await expect(runSplitRepo.insertWithState(answer({ effectiveOn: '2027-04-01' }), state, () => null)).rejects.toThrow('db-down')
    expect(answers.map((r) => r.id)).toEqual([id])
  })

  test('insertWithState without the hooks throws instead of writing a row alone', async () => {
    const { runSplitRepo, answers } = makeRunSplitFake()
    await expect(runSplitRepo.insertWithState(answer(), { buckets: [], cashCents: 0, closed: [], ages: {} }, () => null)).rejects.toThrow('hooks')
    expect(answers).toHaveLength(0)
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
