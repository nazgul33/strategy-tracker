import { describe, test, expect } from 'bun:test'
import { emptyState, type RunState } from '@st/core'
import { makeRunSplitFake, runWriteOver } from './run-split-fakes'
import { fakeRepos } from './booking-fakes'
import { activeRun, makeCaptureFakes } from './wire-capture-fakes'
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

  describe('runWriteOver', () => {
    const world = () => {
      const log: string[] = []
      const ledger: unknown[] = []
      let state: RunState = { ...emptyState(2), cashCents: 100 }
      const bucketRepo = {
        async loadState(_runId: number) { return state },
        async saveState(_runId: number, s: RunState) { log.push('state'); state = s },
      }
      const ledgerRepo = { async insert(l: unknown) { log.push('ledger'); ledger.push(l) } }
      const run = runWriteOver(bucketRepo, ledgerRepo as never, ledger)
      const entry = { runId: 1, kind: 'split', amountCents: 5, ref: '{}' } as const
      return { log, ledger, bucketRepo, ledgerRepo, run, entry, cash: () => state.cashCents }
    }

    test('writes the ledger row before the state, as the real repository does', async () => {
      const w = world()
      await w.run.write(1, { ...emptyState(2), cashCents: 105 }, w.entry)
      expect(w.log).toEqual(['ledger', 'state'])
      expect(w.cash()).toBe(105)
    })

    test('a null ledger row writes the state alone', async () => {
      const w = world()
      await w.run.write(1, { ...emptyState(2), cashCents: 105 }, null)
      expect(w.log).toEqual(['state'])
      expect(w.ledger).toHaveLength(0)
    })

    test('a failing ledger insert leaves the state alone', async () => {
      const w = world()
      w.ledgerRepo.insert = async () => { throw new Error('ledger-down') }
      await expect(w.run.write(1, { ...emptyState(2), cashCents: 105 }, w.entry)).rejects.toThrow('ledger-down')
      expect(w.log).toEqual([])
      expect(w.cash()).toBe(100)
    })

    test('a failing state save takes the ledger row back', async () => {
      const w = world()
      w.bucketRepo.saveState = async () => { throw new Error('db-down') }
      await expect(w.run.write(1, { ...emptyState(2), cashCents: 105 }, w.entry)).rejects.toThrow('db-down')
      expect(w.ledger).toHaveLength(0)
      expect(w.cash()).toBe(100)
    })
  })

  test('the booking and capture fixtures answer an MR split through insertWithState: the answer, the ledger row and the state', async () => {
    const entry = (id: number) => ({ runId: 1, kind: 'split', amountCents: 1240, ref: `{"answerId":${id}}` })
    const state = { ...emptyState(2), cashCents: 4242 }

    const b = fakeRepos()
    const bid = await b.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SOXL', name: 'b', poolCents: 1000, costPpm: 10 })
    const bAnswer = await b.repos.runSplitRepo.insertWithState(answer({ runId: bid }), state, (id) => ({ ...entry(id), runId: bid }))
    expect(b._stores.runSplits.answers.map((r) => r.id)).toEqual([bAnswer])
    expect(b._stores.ledger).toHaveLength(1)
    expect((await b.repos.bucketRepo.loadState(bid)).cashCents).toBe(4242)

    const c = makeCaptureFakes({ runs: [activeRun(1, 'SOXL')] })
    const cAnswer = await c.repos.runSplitRepo.insertWithState(answer(), state, entry)
    expect(cAnswer).toBeGreaterThan(0)
    expect(c.ledger).toHaveLength(1)
    expect(c.stateFor(1).cashCents).toBe(4242)
  })
})
