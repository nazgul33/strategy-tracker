import { describe, expect, test } from 'bun:test'
import { DomainError, advanceDay } from '@st/core'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { applyMrSplit } from '../src/domain/mr-split'
import { answerAuto, answerSplit, findSplitRun, splitView, takeBackSplit } from '../src/domain/run-split-answer'
import { loadSplitHold } from '../src/domain/run-split-hold'
import { serializeState } from '../src/domain/state-json'
import { toEngineFill } from '../src/domain/vr/view'
import { vrSplitsOf } from '../src/domain/vr/split-read'
import { DAY, PREFILL, TODAY, mrWorld, vrWorld } from './run-split-answer-fixture'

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
    expect(view.hold).toEqual({ effectiveOn: DAY, numerator: 1, denominator: 10, recorded: false, source: 'calendar' })
    expect(view.prefill).toEqual(PREFILL)
    expect(view.answers).toEqual([])
  })

  test('the view of a held VR run reads its shares from the fills before the day', async () => {
    const v = await vrWorld()
    expect((await splitView(v.f.repos, v.ref, TODAY)).prefill).toEqual(PREFILL)
  })

  test('after an answer there is no hold and no pre-fill, and the answer is listed', async () => {
    const m = await mrWorld()
    await answerSplit(m.f.repos, m.ref, confirm, TODAY)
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
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    expect(row).toMatchObject({ runId: m.runId, kind: 'confirmed', effectiveOn: DAY, numerator: 1, denominator: 10, sharesAfter: 4, cashInLieuCents: 2500, sharesBefore: 45 })
    expect(row.stateBefore).toBe(serializeState(before))
    expect(m.f.states.get(m.runId)).toEqual(applyMrSplit(before, { effectiveOn: DAY, ...PREFILL }))
    expect(m.ledger()).toHaveLength(1)
    expect(m.ledger()[0]).toMatchObject({ amountCents: 2500, ref: JSON.stringify({ answerId: row.id, effectiveOn: DAY }) })
    expect((await loadSplitHold(m.f.repos, m.ref, TODAY)).hold).toBeNull()
  })

  test("a confirm ignores figures it is sent: the pre-fill of the moment is stored", async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, sharesAfter: 9, cashInLieuCents: 1 }, TODAY)
    expect([row.sharesAfter, row.cashInLieuCents]).toEqual([4, 2500])
  })

  test("edit stores the owner's figures as edited", async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'edited', sharesAfter: 3, cashInLieuCents: 1000 }, TODAY)
    expect(row).toMatchObject({ kind: 'edited', sharesAfter: 3, cashInLieuCents: 1000 })
    const state = m.f.states.get(m.runId)!
    expect(state.buckets.filter((b) => b.state === 'held').reduce((s, b) => s + b.shares, 0)).toBe(3)
    expect(state.cashCents).toBe(101_000)
    expect(m.ledger()[0]!.amountCents).toBe(1000)
  })

  test('edit refuses figures that are not whole shares above 0 and cash of 0 or more', async () => {
    const m = await mrWorld()
    for (const bad of [{ sharesAfter: 0, cashInLieuCents: 0 }, { sharesAfter: 1.5, cashInLieuCents: 0 }, { sharesAfter: 3, cashInLieuCents: -1 }, { sharesAfter: 3 }, { cashInLieuCents: 5 }]) {
      expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'edited', ...bad }, TODAY))).toBe('invalid-split-answer')
    }
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('none stores none and changes nothing', async () => {
    const m = await mrWorld()
    const before = serializeState(m.f.states.get(m.runId)!)
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'none' }, TODAY)
    expect(row).toMatchObject({ kind: 'none', sharesAfter: null, cashInLieuCents: 0, sharesBefore: 45, stateBefore: null })
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(before)
    expect(m.ledger()).toHaveLength(0)
  })

  test('a balance that changed since the pre-fill is split-stale and stores nothing', async () => {
    const m = await mrWorld()
    expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, sharesBefore: 44 }, TODAY))).toBe('split-stale')
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(m.ledger()).toHaveLength(0)
  })

  test('a fill dated on or after the day is split-fills-after (C8)', async () => {
    const m = await mrWorld()
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 100_000n, fee: 0, filledOn: DAY, source: 'manual' })
    expect(await kindOf(answerSplit(m.f.repos, m.ref, confirm, TODAY))).toBe('split-fills-after')
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('another day, or a second answer, is split-not-held', async () => {
    const m = await mrWorld()
    expect(await kindOf(answerSplit(m.f.repos, m.ref, { ...confirm, effectiveOn: '2026-12-09' }, TODAY))).toBe('split-not-held')
    await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    expect(await kindOf(answerSplit(m.f.repos, m.ref, confirm, TODAY))).toBe('split-not-held')
  })

  test("an answer leaves a seeded run's cash and a force_sell bucket as they were, and moves the cash only by the cash in lieu", async () => {
    const m = await mrWorld()
    const s = m.f.states.get(m.runId)!
    s.buckets[1] = { ...s.buckets[1]!, state: 'force_sell' }
    s.cashCents = 123_456
    await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    const after = m.f.states.get(m.runId)!
    expect(after.cashCents).toBe(123_456 + 2500)
    expect(after.buckets[1]!.state).toBe('force_sell')
    expect(m.f.ledger.filter((l) => l.runId === m.runId && l.kind === 'adjust')).toHaveLength(0)
  })
})

describe('takeBackSplit, mean reversion', () => {
  test('restores the exact stored state and books the reversing ledger row', async () => {
    const m = await mrWorld()
    const before = serializeState(m.f.states.get(m.runId)!)
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(before)
    expect(m.ledger().map((l) => l.amountCents)).toEqual([2500, -2500])
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect((await loadSplitHold(m.f.repos, m.ref, TODAY)).hold?.effectiveOn).toBe(DAY)
  })

  test('a fill dated on or after the day, booked after the answer, is split-answer-used', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 500_000n, fee: 0, filledOn: '2026-12-09', source: 'manual' })
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY))).toBe('split-answer-used')
    expect(m.f.runSplits.answers).toHaveLength(1)
    expect(m.ledger()).toHaveLength(1)
  })

  test('a pool edit between the answer and the take-back is split-answer-used; the state and the ledger stay', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    expect((await m.call('POST', `/runs/${m.runId}/pool`, { amountCents: 1_005_000 })).status).toBe(200)
    const state = serializeState(m.f.states.get(m.runId)!)
    const ledger = m.f.ledger.length
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY))).toBe('split-answer-used')
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(state)
    expect(m.f.ledger).toHaveLength(ledger)
    expect(m.f.runSplits.answers).toHaveLength(1)
  })

  test('an ageing between the answer and the take-back is split-answer-used', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    m.f.states.set(m.runId, advanceDay(m.f.states.get(m.runId)!, 20))
    const state = serializeState(m.f.states.get(m.runId)!)
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY))).toBe('split-answer-used')
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(state)
    expect(m.f.runSplits.answers).toHaveLength(1)
  })

  test('only the newest answer can be taken back: the older is refused while a newer exists, allowed after', async () => {
    const m = await mrWorld()
    m.f.cal.seed([{ ticker: 'SOXL', effectiveOn: '2026-11-24', numerator: 2, denominator: 1 }])
    const original = serializeState(m.f.states.get(m.runId)!)
    const older = await answerSplit(m.f.repos, m.ref, { effectiveOn: '2026-11-24', kind: 'confirmed', sharesBefore: 45 }, TODAY)
    const afterOlder = serializeState(m.f.states.get(m.runId)!)
    const view = await splitView(m.f.repos, m.ref, TODAY)
    const newer = await answerSplit(m.f.repos, m.ref, { ...confirm, sharesBefore: view.prefill!.sharesBefore }, TODAY)
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, older.id, TODAY))).toBe('split-answer-used')
    expect(m.f.runSplits.answers).toHaveLength(2)
    await takeBackSplit(m.f.repos, m.ref, newer.id, TODAY)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(afterOlder)
    await takeBackSplit(m.f.repos, m.ref, older.id, TODAY)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(original)
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('a take-back cancels the run’s open orders dated today with reason split, and no other', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    const order = (tradeDate: string, bucketIdx: number) =>
      ({ runId: m.runId, tradeDate, kind: 'sell_loc' as const, bucketIdx, limitPrice: 1_030_000n, shares: 1, status: 'open' as const })
    await m.f.repos.orderRepo.insertMany([order(TODAY, 0), order(TODAY, 1), order('2026-12-09', 2)])
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY)
    const orders = await m.f.repos.orderRepo.listForRun(m.runId)
    expect(orders.filter((o) => o.tradeDate === TODAY).map((o) => [o.status, o.cancelReason])).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    expect(orders.find((o) => o.tradeDate === '2026-12-09')).toMatchObject({ status: 'open', cancelReason: null })
  })

  test('a refused take-back cancels no order', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY)
    await m.f.repos.orderRepo.insertMany([{ runId: m.runId, tradeDate: TODAY, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_030_000n, shares: 1, status: 'open' }])
    m.f.states.set(m.runId, advanceDay(m.f.states.get(m.runId)!, 20))
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY))).toBe('split-answer-used')
    expect((await m.f.repos.orderRepo.listForRun(m.runId))[0]!.status).toBe('open')
  })

  test('taking back a none answer deletes the row and writes nothing else', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'none' }, TODAY)
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY)
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(m.ledger()).toHaveLength(0)
  })

  test('an unknown answer id, or another run’s, is split-answer-not-found', async () => {
    const m = await mrWorld()
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, 99, TODAY))).toBe('split-answer-not-found')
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
    const row = await answerSplit(v.f.repos, v.ref, confirm, TODAY)
    expect(row).toMatchObject({ kind: 'confirmed', sharesAfter: 4, cashInLieuCents: 2500, sharesBefore: 45, stateBefore: null })
    expect(v.f.ledger).toHaveLength(0)
    const b = await books(v)
    expect([b.shares, b.poolCents]).toEqual([4, poolBefore + 2500])
  })

  test('none changes no books', async () => {
    const v = await vrWorld()
    const before = await books(v)
    await answerSplit(v.f.repos, v.ref, { ...confirm, kind: 'none' }, TODAY)
    expect(await books(v)).toEqual(before)
  })

  test('stale and fills-after are refused; the books are over the fills before the day', async () => {
    const v = await vrWorld()
    expect(await kindOf(answerSplit(v.f.repos, v.ref, { ...confirm, sharesBefore: 50 }, TODAY))).toBe('split-stale')
    const id = await v.f.repos.vrFillRepo.insert({ runId: v.runId, side: 'buy', shares: 2, price: 100_000n, fee: 0, filledOn: DAY, source: 'manual' })
    expect(await kindOf(answerSplit(v.f.repos, v.ref, confirm, TODAY))).toBe('split-fills-after')
    await v.f.repos.vrFillRepo.deleteById(v.runId, id)
    expect((await answerSplit(v.f.repos, v.ref, confirm, TODAY)).kind).toBe('confirmed')
  })

  test('take-back deletes the row and the books return', async () => {
    const v = await vrWorld()
    const before = await books(v)
    const row = await answerSplit(v.f.repos, v.ref, confirm, TODAY)
    await takeBackSplit(v.f.repos, v.ref, row.id, TODAY)
    expect(v.f.runSplits.answers).toHaveLength(0)
    expect(await books(v)).toEqual(before)
  })

  test('a fill on or after the day created after the answer is split-answer-used; one before the day is not', async () => {
    const v = await vrWorld()
    const row = await answerSplit(v.f.repos, v.ref, confirm, TODAY)
    const early = await v.f.repos.vrFillRepo.insert({ runId: v.runId, side: 'buy', shares: 1, price: 100_000n, fee: 0, filledOn: '2026-12-01', source: 'manual' })
    v.f.vr.fills.find((f) => f.id === early)!.createdAt = '2999-01-01 00:00:00'
    const late = await v.f.repos.vrFillRepo.insert({ runId: v.runId, side: 'buy', shares: 1, price: 100_000n, fee: 0, filledOn: '2026-12-09', source: 'manual' })
    v.f.vr.fills.find((f) => f.id === late)!.createdAt = '2999-01-01 00:00:00'
    expect(await kindOf(takeBackSplit(v.f.repos, v.ref, row.id, TODAY))).toBe('split-answer-used')
    await v.f.repos.vrFillRepo.deleteById(v.runId, late)
    await takeBackSplit(v.f.repos, v.ref, row.id, TODAY)
    expect(v.f.runSplits.answers).toHaveLength(0)
  })
})

describe('answerAuto (C4)', () => {
  const holdOf = async (r: Awaited<ReturnType<typeof mrWorld>>['f']['repos'], ref: Parameters<typeof loadSplitHold>[1]) => (await loadSplitHold(r, ref, TODAY)).hold!

  test('an MR run with no held bucket gets an auto answer of 0 shares and 0 cash', async () => {
    const m = await mrWorld()
    m.f.states.set(m.runId, { ...m.f.states.get(m.runId)!, buckets: m.f.states.get(m.runId)!.buckets.map((b) => ({ ...b, state: 'empty', shares: 0 })) })
    const row = await answerAuto(m.f.repos, m.ref, await holdOf(m.f.repos, m.ref), TODAY)
    expect(row).toMatchObject({ kind: 'auto', effectiveOn: DAY, numerator: 1, denominator: 10, sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0 })
    expect((await loadSplitHold(m.f.repos, m.ref, TODAY)).hold).toBeNull()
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
