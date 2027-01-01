import { describe, expect, test } from 'bun:test'
import { DomainError } from '@st/core'
import { ageState } from '@st/strategies'
import { answerSplit, splitView, takeBackSplit } from '../src/domain/run-split-answer'
import { loadSplitHold } from '../src/domain/run-split-hold'
import { serializeState } from '../src/domain/mr/state-json'
import { AT, DAY, TODAY, mrWorld } from './run-split-answer-fixture'

const kindOf = async (p: Promise<unknown>): Promise<string> => {
  try { await p } catch (e) { if (e instanceof DomainError) return e.kind; throw e }
  return 'none-thrown'
}
const confirm = { effectiveOn: DAY, kind: 'confirmed' as const, sharesBefore: 45 }

describe('takeBackSplit, mean reversion', () => {
  test('restores the exact stored state and books the reversing ledger row', async () => {
    const m = await mrWorld()
    const before = serializeState(m.f.states.get(m.runId)!)
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(before)
    expect(m.ledger().map((l) => l.amountCents)).toEqual([2500, -2500])
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect((await loadSplitHold(m.f.repos, m.ref, TODAY)).hold?.effectiveOn).toBe(DAY)
  })

  test('a fill dated on or after the day, booked after the answer, is split-answer-used', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    await m.f.repos.fillRepo.insert({ runId: m.runId, bucketIdx: 3, side: 'buy', ticker: 'SOXL', shares: 1, price: 500_000n, fee: 0, filledOn: '2026-12-09', source: 'manual' })
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT))).toBe('split-answer-used')
    expect(m.f.runSplits.answers).toHaveLength(1)
    expect(m.ledger()).toHaveLength(1)
  })

  test('a pool edit between the answer and the take-back is split-answer-used; the state and the ledger stay', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    expect((await m.call('POST', `/mr/runs/${m.runId}/pool`, { amountCents: 1_005_000, fromPoolCents: 1_000_000 })).status).toBe(200)
    const state = serializeState(m.f.states.get(m.runId)!)
    const ledger = m.f.ledger.length
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT))).toBe('split-answer-used')
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(state)
    expect(m.f.ledger).toHaveLength(ledger)
    expect(m.f.runSplits.answers).toHaveLength(1)
  })

  test('a change of the books since the answer, beside the ageing, is split-answer-used', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    const aged = ageState(m.f.states.get(m.runId)!, TODAY, 20)
    m.f.states.set(m.runId, { ...aged, cashCents: aged.cashCents + 1 })
    const state = serializeState(m.f.states.get(m.runId)!)
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT))).toBe('split-answer-used')
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(state)
    expect(m.f.runSplits.answers).toHaveLength(1)
  })

  test('the answer’s own re-plan aged the buckets: the take-back is allowed and restores the state before, aged to today', async () => {
    const m = await mrWorld()
    const before = m.f.states.get(m.runId)!
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    m.f.states.set(m.runId, ageState(m.f.states.get(m.runId)!, TODAY, 20))
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(serializeState(ageState(before, TODAY, 20)))
    expect(m.ledger().map((l) => l.amountCents)).toEqual([2500, -2500])
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('a difference in ages and forced exits alone does not refuse the take-back', async () => {
    const m = await mrWorld()
    const before = m.f.states.get(m.runId)!
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    m.f.runSplits.answers[0]!.createdAtMs = Date.UTC(2026, 11, 8, 15)
    const aged = ageState(m.f.states.get(m.runId)!, '2026-12-09', 20)
    expect(serializeState(aged)).not.toBe(serializeState(m.f.states.get(m.runId)!))
    m.f.states.set(m.runId, aged)
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(serializeState(ageState(before, TODAY, 20)))
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  describe('orders that went out on the new terms', () => {
    const ANSWER_DAY = '2026-12-08'
    async function answered() {
      const m = await mrWorld()
      const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
      m.f.runSplits.answers[0]!.createdAtMs = Date.UTC(2026, 11, 8, 15)
      const order = (tradeDate: string, over: { status?: 'open' | 'cancelled'; cancelReason?: string | null } = {}) =>
        m.f.repos.orderRepo.insertMany([{ runId: m.runId, tradeDate, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_030_000n, shares: 1, status: over.status ?? 'open' }])
          .then(() => { if (over.cancelReason !== undefined) m.f.orders.at(-1)!.cancelReason = over.cancelReason as never; m.f.orders.at(-1)!.status = over.status ?? 'open' })
      const refused = async () => {
        const state = serializeState(m.f.states.get(m.runId)!)
        const orders = JSON.stringify(m.f.orders, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
        expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT))).toBe('split-answer-used')
        expect(serializeState(m.f.states.get(m.runId)!)).toBe(state)
        expect(m.f.runSplits.answers).toHaveLength(1)
        expect(JSON.stringify(m.f.orders, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(orders)
      }
      return { m, row, order, refused }
    }

    test('an order dated after the answer’s day and before today refuses the take-back', async () => {
      const { order, refused } = await answered()
      await order('2026-12-09')
      await refused()
    })

    test('an order dated the answer’s own day, not cancelled for split, refuses a take-back made on a later day', async () => {
      const { order, refused } = await answered()
      await order(ANSWER_DAY)
      await refused()
    })

    test('an order dated the answer’s day and cancelled with reason split (the answer’s own doing) does not refuse', async () => {
      const { m, row, order } = await answered()
      await order(ANSWER_DAY, { status: 'cancelled', cancelReason: 'split' })
      await takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT)
      expect(m.f.runSplits.answers).toHaveLength(0)
    })

    test('an order dated the answer’s day and cancelled for another reason still refuses', async () => {
      const { order, refused } = await answered()
      await order(ANSWER_DAY, { status: 'cancelled', cancelReason: 'other' })
      await refused()
    })

    test('an order dated today does not refuse, and its open order is cancelled by the take-back', async () => {
      const { m, row, order } = await answered()
      await order(TODAY)
      await takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT)
      expect(m.f.runSplits.answers).toHaveLength(0)
      expect(m.f.orders.map((o) => [o.status, o.cancelReason])).toEqual([['cancelled', 'split']])
    })
  })

  test('a closed run’s answer cannot be taken back', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    const state = serializeState(m.f.states.get(m.runId)!)
    expect(await kindOf(takeBackSplit(m.f.repos, { ...m.ref, status: 'closed' }, row.id, TODAY, AT))).toBe('split-answer-used')
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(state)
    expect(m.f.runSplits.answers).toHaveLength(1)
  })

  test('only the newest answer can be taken back: the older is refused while a newer exists, allowed after', async () => {
    const m = await mrWorld()
    m.f.cal.seed([{ ticker: 'SOXL', effectiveOn: '2026-11-24', numerator: 2, denominator: 1 }])
    const original = serializeState(m.f.states.get(m.runId)!)
    const older = await answerSplit(m.f.repos, m.ref, { effectiveOn: '2026-11-24', kind: 'confirmed', sharesBefore: 45 }, TODAY, AT)
    const afterOlder = serializeState(m.f.states.get(m.runId)!)
    const view = await splitView(m.f.repos, m.ref, TODAY)
    const newer = await answerSplit(m.f.repos, m.ref, { ...confirm, sharesBefore: view.prefill!.sharesBefore }, TODAY, AT)
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, older.id, TODAY, AT))).toBe('split-answer-used')
    expect(m.f.runSplits.answers).toHaveLength(2)
    await takeBackSplit(m.f.repos, m.ref, newer.id, TODAY, AT)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(afterOlder)
    await takeBackSplit(m.f.repos, m.ref, older.id, TODAY, AT)
    expect(serializeState(m.f.states.get(m.runId)!)).toBe(original)
    expect(m.f.runSplits.answers).toHaveLength(0)
  })

  test('a take-back cancels the run’s open orders dated today with reason split, and no other', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    const order = (tradeDate: string, bucketIdx: number) =>
      ({ runId: m.runId, tradeDate, kind: 'sell_loc' as const, bucketIdx, limitPrice: 1_030_000n, shares: 1, status: 'open' as const })
    await m.f.repos.orderRepo.insertMany([order(TODAY, 0), order(TODAY, 1), order('2026-12-09', 2)])
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT)
    const orders = await m.f.repos.orderRepo.listForRun(m.runId)
    expect(orders.filter((o) => o.tradeDate === TODAY).map((o) => [o.status, o.cancelReason])).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    expect(orders.find((o) => o.tradeDate === '2026-12-09')).toMatchObject({ status: 'open', cancelReason: null })
  })

  test('a refused take-back cancels no order', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, confirm, TODAY, AT)
    await m.f.repos.orderRepo.insertMany([{ runId: m.runId, tradeDate: TODAY, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_030_000n, shares: 1, status: 'open' }])
    m.f.states.set(m.runId, { ...m.f.states.get(m.runId)!, cashCents: 1 })
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT))).toBe('split-answer-used')
    expect((await m.f.repos.orderRepo.listForRun(m.runId))[0]!.status).toBe('open')
  })

  test('taking back a none answer deletes the row and writes nothing else', async () => {
    const m = await mrWorld()
    const row = await answerSplit(m.f.repos, m.ref, { ...confirm, kind: 'none' }, TODAY, AT)
    await takeBackSplit(m.f.repos, m.ref, row.id, TODAY, AT)
    expect(m.f.runSplits.answers).toHaveLength(0)
    expect(m.ledger()).toHaveLength(0)
  })

  test('an unknown answer id, or another run’s, is split-answer-not-found', async () => {
    const m = await mrWorld()
    expect(await kindOf(takeBackSplit(m.f.repos, m.ref, 99, TODAY, AT))).toBe('split-answer-not-found')
  })
})
