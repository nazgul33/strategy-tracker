import { describe, expect, spyOn, test } from 'bun:test'
import { DomainError } from '@st/core'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { applyMrSplit } from '../src/domain/mr/split'
import { answerAuto, answerSplit, findSplitRun, splitView, takeBackSplit } from '../src/domain/run-split-answer'
import { openSplitFor } from '../src/domain/split-open'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { seedMrRun } from '../src/domain/mr/booking'
import { createRun } from './http-fakes'
import { serializeState } from '../src/domain/mr/state-json'
import { toEngineFill } from '../src/domain/vr/view'
import { vrSplitsOf } from '../src/domain/vr/split-read'
import { cycle1 } from './vr-day-fixture'
import { AT, DAY, PREFILL, TODAY, mrWorld, vrWorld, world } from './run-split-answer-fixture'

const kindOf = async (p: Promise<unknown>): Promise<string> => {
  try { await p } catch (e) { if (e instanceof DomainError) return e.kind; throw e }
  return 'none-thrown'
}
const confirm = { effectiveOn: DAY, kind: 'confirmed' as const, sharesBefore: 45 }

describe('findSplitRun and splitView', () => {
  test('an MR id, a VR id and an unknown one', async () => {
    const m = await mrWorld()
    expect(await findSplitRun(m.f.repos, m.runId)).toEqual(m.ref)
    const v = await vrWorld()
    expect(await findSplitRun(v.f.repos, v.runId)).toEqual(v.ref)
    expect(await findSplitRun(v.f.repos, 987654)).toBeNull()
  })

  test('the view of a held MR run: the hold, the pre-fill and no answers', async () => {
    const m = await mrWorld()
    const view = await splitView(m.f.repos, m.ref, TODAY)
    expect(view.hold).toEqual({ effectiveOn: DAY, numerator: 1, denominator: 10, recorded: false, source: 'calendar', found: 'due', seen: null })
    expect(view.prefill).toEqual(PREFILL)
    expect(view.answers).toEqual([])
  })

  test('the view of a held VR run reads its shares from the fills before the day', async () => {
    const v = await vrWorld()
    expect((await splitView(v.f.repos, v.ref, TODAY)).prefill).toEqual(PREFILL)
  })

  test('after an answer there is no hold and no pre-fill, and the answer is listed', async () => {
    const m = await mrWorld()
    await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    const view = await splitView(m.f.repos, m.ref, TODAY)
    expect(view.hold).toBeNull()
    expect(view.prefill).toBeNull()
    expect(view.answers.map((a) => a.kind)).toEqual(['confirmed'])
  })
})

describe('answerSplit, mean reversion', () => {
  test('confirm stores the pre-fill, applies it to the stored state once and books one split ledger row', async () => {
    const m = await mrWorld()
    const before = m.f.states.get(m.runId)!
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    expect(row).toMatchObject({ runId: m.runId, kind: 'confirmed', effectiveOn: DAY, numerator: 1, denominator: 10, sharesAfter: 4, cashInLieuCents: 2500, sharesBefore: 45 })
    expect(row.stateBefore).toBe(serializeState(before))
    expect(m.f.states.get(m.runId)).toEqual(applyMrSplit(before, { effectiveOn: DAY, ...PREFILL }))
    expect(m.ledger()).toHaveLength(1)
    expect(m.ledger()[0]).toMatchObject({ amountCents: 2500, ref: JSON.stringify({ answerId: row.id, effectiveOn: DAY }) })
    expect((await openSplitFor(m.f.repos, m.ref, TODAY)).open).toBeNull()
  })

  test('a confirm that sends the shares it showed is stored; a different count is split-stale and stores nothing', async () => {
    const m = await mrWorld()
    expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, sharesAfter: 9 }, TODAY, AT))).toBe('split-stale')
    expect(m.f.runSplits.answers).toEqual([])
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, sharesAfter: 4 }, TODAY, AT)
    expect([row.sharesAfter, row.cashInLieuCents]).toEqual([4, 2500])
  })

  test('a confirm that sends the cash it showed is stored; a different cash is split-stale and stores nothing (the answer never changes money silently)', async () => {
    const m = await mrWorld()
    expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, cashInLieuCents: 1 }, TODAY, AT))).toBe('split-stale')
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(m.ledger()).toHaveLength(0)
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, cashInLieuCents: 2500 }, TODAY, AT)
    expect([row.kind, row.cashInLieuCents]).toEqual(['confirmed', 2500])
  })

  test("edit stores the owner's figures as edited", async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'edited', sharesAfter: 3, cashInLieuCents: 1000 }, TODAY, AT)
    expect(row).toMatchObject({ kind: 'edited', sharesAfter: 3, cashInLieuCents: 1000 })
    const state = m.f.states.get(m.runId)!
    expect(state.buckets.filter((b) => b.state === 'held').reduce((s, b) => s + b.shares, 0)).toBe(3)
    expect(state.cashCents).toBe(101_000)
    expect(m.ledger()[0]!.amountCents).toBe(1000)
  })

  test('edit refuses figures that are not whole shares above 0 and cash of 0 or more', async () => {
    const m = await mrWorld()
    for (const bad of [{ sharesAfter: 0, cashInLieuCents: 0 }, { sharesAfter: 1.5, cashInLieuCents: 0 }, { sharesAfter: 3, cashInLieuCents: -1 }, { sharesAfter: 3 }, { cashInLieuCents: 5 }]) {
      expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'edited', ...bad }, TODAY, AT))).toBe('invalid-split-answer')
    }
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('the row, the state and the ledger row are written by one insertWithState call, and the plain insert is not used', async () => {
    const m = await mrWorld()
    const withState = spyOn(m.f.repos.runSplitRepo, 'insertWithState')
    const plain = spyOn(m.f.repos.runSplitRepo, 'insert')
    await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    expect(withState).toHaveBeenCalledTimes(1)
    expect(plain).not.toHaveBeenCalled()
  })

  test('a failing state save stores no answer, no ledger row and leaves the state as it was', async () => {
    const m = await mrWorld()
    const before = serializeState(m.f.states.get(m.runId)!)
    const save = m.f.repos.bucketRepo.saveState
    m.f.repos.bucketRepo.saveState = async () => { throw new Error('db-down') }
    await expect(answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)).rejects.toThrow('db-down')
    m.f.repos.bucketRepo.saveState = save
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(m.ledger()).toHaveLength(0)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(before)
    expect((await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)).kind).toBe('confirmed')
  })

  test('a failing ledger insert stores no answer and puts the state back', async () => {
    const m = await mrWorld()
    const before = serializeState(m.f.states.get(m.runId)!)
    const insert = m.f.repos.ledgerRepo.insert
    m.f.repos.ledgerRepo.insert = async () => { throw new Error('ledger-down') }
    await expect(answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)).rejects.toThrow('ledger-down')
    m.f.repos.ledgerRepo.insert = insert
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(before)
  })

  test('none stores none and changes nothing', async () => {
    const m = await mrWorld()
    const before = serializeState(m.f.states.get(m.runId)!)
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'none' }, TODAY, AT)
    expect(row).toMatchObject({ kind: 'none', sharesAfter: null, cashInLieuCents: 0, sharesBefore: 45, stateBefore: null })
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(before)
    expect(m.ledger()).toHaveLength(0)
  })

  test('a balance that changed since the pre-fill is split-stale and stores nothing', async () => {
    const m = await mrWorld()
    expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, sharesBefore: 44 }, TODAY, AT))).toBe('split-stale')
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(m.ledger()).toHaveLength(0)
  })

  test('a fill dated on or after the day is split-fills-after (C8)', async () => {
    const m = await mrWorld()
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 100_000n, fee: 0, filledOn: DAY, source: 'manual' })
    expect(await kindOf(answerSplit(m.f.repos, m.ref, confirm, TODAY, AT))).toBe('split-fills-after')
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('another day, or a second answer, is split-not-held', async () => {
    const m = await mrWorld()
    expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, effectiveOn: '2026-12-09' }, TODAY, AT))).toBe('split-not-held')
    await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    expect(await kindOf(answerSplit(m.f.repos, m.ref, confirm, TODAY, AT))).toBe('split-not-held')
  })

  test("an answer leaves a seeded run's cash and a force_sell bucket as they were, and moves the cash only by the cash in lieu", async () => {
    const m = await mrWorld()
    const s = m.f.states.get(m.runId)!
    s.buckets[1] = { ...s.buckets[1]!, state: 'force_sell' }
    s.cashCents = 123_456
    await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    const after = m.f.states.get(m.runId)!
    expect(after.cashCents).toBe(123_456 + 2500)
    expect(after.buckets[1]!.state).toBe('force_sell')
    expect(m.f.ledger.filter((l) => l.runId === m.runId && l.kind === 'adjust')).toHaveLength(0)
  })
})

describe('answerSplit and takeBackSplit, Value Rebalancing', () => {
  const books = async (v: Awaited<ReturnType<typeof vrWorld>>) => {
    const [fills, moves, answers] = await Promise.all([v.f.repos.vrFillRepo.listForRun(v.runId), v.f.repos.vrCashRepo.listForRun(v.runId), v.f.repos.runSplitRepo.listForRun(v.runId)])
    return vrBooks(fills.map(toEngineFill), moves, vrSplitsOf(answers))
  }

  test('confirm stores the row only; the books read through it', async () => {
    const v = await vrWorld()
    const poolBefore = (await books(v)).poolCents
    const row = await answerSplit(v.f.repos, v.ref, confirm, TODAY, AT)
    expect(row).toMatchObject({ kind: 'confirmed', sharesAfter: 4, cashInLieuCents: 2500, sharesBefore: 45, stateBefore: null })
    expect(v.f.ledger).toHaveLength(0)
    const b = await books(v)
    expect([b.shares, b.poolCents]).toEqual([4, poolBefore + 2500])
  })

  test('none changes no books', async () => {
    const v = await vrWorld()
    const before = await books(v)
    await answerSplit(v.f.repos, v.ref, { ...confirm, kind: 'none' }, TODAY, AT)
    expect(await books(v)).toEqual(before)
  })

  test('stale and fills-after are refused; the books are over the fills before the day', async () => {
    const v = await vrWorld()
    expect(await kindOf(answerSplit(v.f.repos, v.ref, { ...confirm, sharesBefore: 50 }, TODAY, AT))).toBe('split-stale')
    const id = await v.f.repos.vrFillRepo.insert({ runId: v.runId, side: 'buy', shares: 2, price: 100_000n, fee: 0, filledOn: DAY, source: 'manual' })
    expect(await kindOf(answerSplit(v.f.repos, v.ref, confirm, TODAY, AT))).toBe('split-fills-after')
    await v.f.repos.vrFillRepo.deleteById(v.runId, id)
    expect((await answerSplit(v.f.repos, v.ref, confirm, TODAY, AT)).kind).toBe('confirmed')
  })

  test('take-back deletes the row and the books return', async () => {
    const v = await vrWorld()
    const before = await books(v)
    const row = await answerSplit(v.f.repos, v.ref, confirm, TODAY, AT)
    await takeBackSplit(v.f.repos, v.ref, row.id, TODAY, AT)
    expect(v.f.runSplits.answers).toHaveLength(0)
    expect(await books(v)).toEqual(before)
  })

  test('a cycle opened after the answer makes the take-back split-answer-used; with none since it is allowed', async () => {
    const v = await vrWorld()
    const row = await answerSplit(v.f.repos, v.ref, confirm, TODAY, AT)
    await takeBackSplit(v.f.repos, v.ref, row.id, TODAY, AT)
    const again = await answerSplit(v.f.repos, v.ref, confirm, TODAY, AT)
    await v.f.repos.vrCycleRepo.open(cycle1(v.runId, { scheduledStart: '2026-12-09', startDate: '2026-12-09' }), null)
    v.f.vr.cycles.at(-1)!.createdAt = '2999-01-01 00:00:00'
    expect(await kindOf(takeBackSplit(v.f.repos, v.ref, again.id, TODAY, AT))).toBe('split-answer-used')
    expect(v.f.runSplits.answers).toHaveLength(1)
    v.f.vr.cycles.at(-1)!.createdAt = '2000-01-01 00:00:00'
    await takeBackSplit(v.f.repos, v.ref, again.id, TODAY, AT)
    expect(v.f.runSplits.answers).toHaveLength(0)
  })

  test('a fill on or after the day created after the answer is split-answer-used; one before the day is not', async () => {
    const v = await vrWorld()
    const row = await answerSplit(v.f.repos, v.ref, confirm, TODAY, AT)
    const early = await v.f.repos.vrFillRepo.insert({ runId: v.runId, side: 'buy', shares: 1, price: 100_000n, fee: 0, filledOn: '2026-12-01', source: 'manual' })
    v.f.vr.fills.find((f) => f.id === early)!.createdAt = '2999-01-01 00:00:00'
    const late = await v.f.repos.vrFillRepo.insert({ runId: v.runId, side: 'buy', shares: 1, price: 100_000n, fee: 0, filledOn: '2026-12-09', source: 'manual' })
    v.f.vr.fills.find((f) => f.id === late)!.createdAt = '2999-01-01 00:00:00'
    expect(await kindOf(takeBackSplit(v.f.repos, v.ref, row.id, TODAY, AT))).toBe('split-answer-used')
    await v.f.repos.vrFillRepo.deleteById(v.runId, late)
    await takeBackSplit(v.f.repos, v.ref, row.id, TODAY, AT)
    expect(v.f.runSplits.answers).toHaveLength(0)
  })
})

describe('answerAuto (C4)', () => {
  const holdOf = async (r: Awaited<ReturnType<typeof mrWorld>>['f']['repos'], ref: Parameters<typeof openSplitFor>[1]) => (await openSplitFor(r, ref, TODAY)).open!

  test('an MR run with no held bucket gets an auto answer of 0 shares and 0 cash', async () => {
    const m = await mrWorld()
    m.f.states.set(m.runId, { ...m.f.states.get(m.runId)!, buckets: m.f.states.get(m.runId)!.buckets.map((b) => ({ ...b, state: 'empty', shares: 0 })) })
    const row = await answerAuto(m.f.repos, m.ref, await holdOf(m.f.repos, m.ref), TODAY)
    expect(row).toMatchObject({ kind: 'auto', effectiveOn: DAY, numerator: 1, denominator: 10, sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0 })
    expect((await openSplitFor(m.f.repos, m.ref, TODAY)).open).toBeNull()
    expect(m.ledger()).toHaveLength(0)
  })

  test('a VR run with 0 shares gets an auto answer', async () => {
    const v = await vrWorld({}, 0)
    expect((await answerAuto(v.f.repos, v.ref, await holdOf(v.f.repos, v.ref), TODAY))?.kind).toBe('auto')
  })

  test('a run with shares gets null and no row', async () => {
    const m = await mrWorld()
    expect(await answerAuto(m.f.repos, m.ref, await holdOf(m.f.repos, m.ref), TODAY)).toBeNull()
    const v = await vrWorld()
    expect(await answerAuto(v.f.repos, v.ref, await holdOf(v.f.repos, v.ref), TODAY)).toBeNull()
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('a held hold that is no longer the run’s hold gets null', async () => {
    const v = await vrWorld({}, 0)
    const hold = await holdOf(v.f.repos, v.ref)
    await answerAuto(v.f.repos, v.ref, hold, TODAY)
    expect(await answerAuto(v.f.repos, v.ref, hold, TODAY)).toBeNull()
  })
})

// 20:30 in New York on the day before DAY: the UTC day of the stamp is DAY's
describe('a run created on the evening before the split', () => {
  async function evening() {
    const w = await world()
    const runId = await createRun(w.app, w.auth, { name: 'mr', ticker: 'SOXL', costPpm: 0, poolCents: 1_000_000 })
    w.f.runs[0]!.createdAt = '2026-12-08 01:30:00'
    return { ...w, runId, ref: (await findSplitRun(w.f.repos, runId))! }
  }

  test('seeded with shares, it is held and its Confirm books the split', async () => {
    const w = await evening()
    await seedMrRun(w.runId, { cashCents: 0, buckets: [{ shares: 45, buyPrice: '100.00', filledOn: '2026-12-07' }] }, { repos: w.f.repos, today: '2026-12-07' })
    expect((await openSplitFor(w.f.repos, w.ref, TODAY)).open?.effectiveOn).toBe(DAY)
    expect(await answerSplit(w.f.repos, w.ref, confirm, TODAY, AT)).toMatchObject({ sharesAfter: 4, cashInLieuCents: 2500 })
  })

  // C8 holds for every run: the way out is to delete the fills, answer, then book them again
  for (const strategy of ['mr', 'vr'] as const) {
    test(`${strategy}: with no shares before the split and a fill on its day, figures are refused, and with the fill deleted it is answered by itself`, async () => {
      const w = await world()
      const made = await w.call('POST', `/${strategy}/runs`, strategy === 'mr'
        ? { name: strategy, ticker: 'SOXL', costPpm: 0, poolCents: 1_000_000 }
        : { name: strategy, ticker: 'SOXL', cashCents: 1_000_000 })
      const runId = made.body.id as number
      const run = strategy === 'mr' ? w.f.runs.find((r) => r.id === runId)! : w.f.vr.runs.find((r) => r.id === runId)!
      run.createdAt = '2026-12-08 01:30:00'
      const ref = (await findSplitRun(w.f.repos, runId))!
      const path = `/${strategy}/runs/${runId}/fills`
      const fill = { side: 'buy', shares: 3, price: '50.00', fee: '0.00', filledOn: DAY }
      const fills = () => (strategy === 'mr' ? w.f.repos.fillRepo.listForRun(runId) : w.f.repos.vrFillRepo.listForRun(runId))
      const books = async () => (strategy === 'mr'
        ? serializeState(await w.f.repos.bucketRepo.loadState(runId))
        : vrBooks((await w.f.repos.vrFillRepo.listForRun(runId)).map(toEngineFill), await w.f.repos.vrCashRepo.listForRun(runId), vrSplitsOf(await w.f.repos.runSplitRepo.listForRun(runId))))
      const hold = async () => (await openSplitFor(w.f.repos, ref, TODAY)).open

      // booked while the run was not held
      delete w.f.settings[SPLIT_HOLD_FROM]
      expect((await w.call('POST', path, fill)).status).toBeLessThan(300)
      const booked = await books()
      w.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'

      const held = (await hold())!
      expect(held.effectiveOn).toBe(DAY)
      expect(await answerAuto(w.f.repos, ref, held, TODAY)).toBeNull()
      expect(await kindOf(answerSplit(w.f.repos, ref, { effectiveOn: DAY, kind: 'confirmed', sharesBefore: 0 }, TODAY, AT))).toBe('split-fills-after')

      const [first] = await fills()
      expect((await w.call('DELETE', `${path}/${first!.id}`)).status).toBeLessThan(300)
      expect(await fills()).toHaveLength(0)
      expect((await hold())?.effectiveOn).toBe(DAY)
      expect((await w.call('POST', path, fill)).body).toEqual({ error: 'split-held' })

      expect((await answerAuto(w.f.repos, ref, held, TODAY))?.kind).toBe('auto')
      expect(await hold()).toBeNull()
      expect((await w.call('POST', path, fill)).status).toBeLessThan(300)
      expect(await fills()).toHaveLength(1)
      expect(await books()).toEqual(booked)
    })
  }
})
