import { describe, expect, test } from 'bun:test'
import { vrBooks } from '@st/strategies/value-rebalancing'
import { heldShares } from '../src/domain/mr/split'
import { answerAuto, answerSplit, splitView, takeBackSplit, type SplitAnswerInput, type SplitRunRef } from '../src/domain/run-split-answer'
import { mrSplitGate, vrSplitGate } from '../src/domain/split-gate'
import { vrSplitsOf } from '../src/domain/vr/split-read'
import { toEngineFill } from '../src/domain/vr/view'
import { PREV, PREV2, TODAY, splitWorld, type SplitWorld } from './split-open-fixture'

const AT = 1_800_000_000

describe.each(['mr', 'vr'] as const)('answering a split of a %s run', (kind) => {
  /** A run holding `shares`, paused by the split unless told otherwise. */
  async function start(shares = 30, over: { status?: 'paused' | 'active'; pauseCause?: 'split' | null } = {}) {
    const w = splitWorld()
    const run = await w.run(kind, shares)
    const row = [...w.f.runs, ...w.f.vr.runs].find((r) => r.id === run.id)!
    Object.assign(row, { status: 'paused', pauseCause: 'split', ...over })
    const ref: SplitRunRef = { id: run.id, strategy: kind, ticker: run.ticker, status: row.status, pauseCause: row.pauseCause, createdAt: run.createdAt }
    const answer = (input: Partial<SplitAnswerInput> = {}) =>
      answerSplit(w.repos, ref, { effectiveOn: TODAY, kind: 'none', sharesBefore: shares, ...input }, TODAY, AT)
    const edited = (sharesAfter = 60, extra: Partial<SplitAnswerInput> = {}) =>
      answer({ kind: 'edited', sharesAfter, cashInLieuCents: 0, numerator: 2, denominator: 1, ...extra })
    return { w, run, ref, row, answer, edited }
  }
  const held = async (w: SplitWorld, runId: number): Promise<number> => {
    if (kind === 'mr') return heldShares(w.f.states.get(runId)!)
    const answers = await w.repos.runSplitRepo.listForRun(runId)
    return vrBooks((await w.repos.vrFillRepo.listForRun(runId)).map(toEngineFill), [], vrSplitsOf(answers)).shares
  }
  const fill = (w: SplitWorld, runId: number, filledOn: string) => kind === 'mr'
    ? w.repos.fillRepo.insert({ runId, bucketIdx: 1, side: 'buy', ticker: 'TQQQ', shares: 1, price: 600_000n, fee: 0, filledOn, source: 'manual' })
    : w.repos.vrFillRepo.insert({ runId, side: 'buy', shares: 1, price: 600_000n, fee: 0, filledOn, source: 'manual' })

  test.each(['pending', 'jump'] as const)('takes a %s split', async (source) => {
    const { w, run, row, edited } = await start()
    w[source]()
    w.event(run.id, { found: source, ...(source === 'jump' ? { numerator: null, denominator: null } : {}) })
    const stored = await edited()
    expect(stored).toMatchObject({ effectiveOn: TODAY, numerator: 2, denominator: 1, kind: 'edited', sharesAfter: 60, sharesBefore: 30 })
    expect(w.f.splitEvents.events).toMatchObject([{ effectiveOn: TODAY, found: source, closedAt: AT, closedBy: 'answered' }])
    expect([row.status, row.pauseCause]).toEqual(['active', null])
    expect(await held(w, run.id)).toBe(60)
  })

  // The record speaks three days after the first finding of its split, so the event past those days counts for nothing of it.
  test('"no split" closes the split by an event that counts for it, not by one that is only near the record', async () => {
    const { w, run, answer } = await start()
    w.pending('2027-02-01')
    w.recorded('2027-02-04')
    w.event(run.id, { effectiveOn: '2027-02-08' })
    await answer({ effectiveOn: '2027-02-04' })
    expect(await w.find(run)).toBeNull()
  })

  test('an answer does not wake a run he had paused', async () => {
    const { w, run, row, answer } = await start(30, { pauseCause: null })
    w.pending()
    w.event(run.id, { found: 'pending', was: 'paused' })
    await answer()
    expect([row.status, row.pauseCause]).toEqual(['paused', null])
    expect(w.f.splitEvents.events[0]!.closedBy).toBe('answered')
  })

  test('the open event of another day of the same split is the one closed', async () => {
    const { w, run, row, answer } = await start()
    w.recorded()
    w.event(run.id, { effectiveOn: PREV, found: 'jump', numerator: null, denominator: null })
    await answer()
    expect(w.f.splitEvents.events).toMatchObject([{ effectiveOn: PREV, found: 'recorded', closedBy: 'answered' }])
    expect(row.status).toBe('active')
  })

  test('with no event yet, one is stored and closed, so that a "no split" of a record is not asked again', async () => {
    const { w, run, answer } = await start(30, { status: 'active', pauseCause: null })
    w.recorded()
    await answer()
    expect(w.f.splitEvents.events).toMatchObject([{ runId: run.id, effectiveOn: TODAY, found: 'recorded', was: 'active', closedAt: AT, closedBy: 'answered' }])
    expect(await w.find(run)).toBeNull()
  })

  test('no shares: the ratio with a count of 0', async () => {
    const refused = await start(0)
    refused.w.jump()
    await expect(refused.edited(5)).rejects.toMatchObject({ kind: 'invalid-split-answer' })
    await expect(refused.edited(0, { cashInLieuCents: 100 })).rejects.toMatchObject({ kind: 'invalid-split-answer' })
    const { w, edited } = await start(0)
    w.jump()
    expect(await edited(0)).toMatchObject({ numerator: 2, denominator: 1, sharesAfter: 0, sharesBefore: 0 })
  })

  test('a run that holds shares needs a count of 1 or more', async () => {
    const { w, edited } = await start()
    w.recorded()
    await expect(edited(0)).rejects.toMatchObject({ kind: 'invalid-split-answer' })
  })

  test('"no split" with a fill of yesterday and one of today is taken and changes no figure', async () => {
    const { w, run, answer } = await start()
    w.recorded(PREV)
    await fill(w, run.id, PREV)
    await fill(w, run.id, TODAY)
    const figures = async () => [await held(w, run.id), JSON.stringify(w.f.states.get(run.id) ?? null, (_k, v) => typeof v === 'bigint' ? v.toString() : v)]
    const before = await figures()
    expect(await answer({ effectiveOn: PREV })).toMatchObject({ kind: 'none', sharesAfter: null, cashInLieuCents: 0 })
    expect(await figures()).toEqual(before)
  })

  test('figures with such fills are refused, with the days and counts', async () => {
    const { w, run, ref, edited } = await start()
    w.recorded(PREV)
    await fill(w, run.id, TODAY)
    await fill(w, run.id, PREV)
    await expect(edited(60, { effectiveOn: PREV })).rejects.toMatchObject({
      kind: 'split-fills-after', message: `2 fills are dated on or after the split of ${PREV}: 1 on ${PREV}, 1 on ${TODAY}`,
    })
    const view = await splitView(w.repos, ref, TODAY)
    expect(view.fillsAfter).toEqual([{ date: PREV, count: 1 }, { date: TODAY, count: 1 }])
    expect(view.question).toBe(true)
    expect(await w.repos.runSplitRepo.listForRun(run.id)).toEqual([])
  })

  test('the view: the open split with its question, and no pre-fill where there is nothing to answer', async () => {
    const { w, run, ref } = await start()
    w.jump()
    expect(await splitView(w.repos, ref, TODAY)).toMatchObject({ hold: { found: 'jump', source: 'prices' }, question: true, prefill: { sharesBefore: 30, sharesAfter: null } })
    w.event(run.id, { found: 'removed' })
    expect(await splitView(w.repos, ref, TODAY)).toMatchObject({ hold: { found: 'removed' }, question: false, prefill: null })
  })

  test.each(['edited', 'none'] as const)('a second answer (%s) takes the place of a "no split" that a record overtook', async (second) => {
    const { w, run, answer, edited } = await start()
    w.due()
    await answer()
    w.recorded()
    const row = second === 'edited' ? await edited() : await answer()
    expect(await w.repos.runSplitRepo.listForRun(run.id)).toMatchObject([{ id: row.id, kind: second }])
    expect(w.f.splitEvents.events).toMatchObject([{ effectiveOn: TODAY, found: 'recorded', closedBy: 'answered' }])
    expect(await w.find(run)).toBeNull()
  })

  test('a second answer over one with figures is refused', async () => {
    const { w, run, edited } = await start()
    w.recorded()
    w.answer(run.id)
    w.event(run.id, { found: 'removed' })
    await expect(edited()).rejects.toMatchObject({ kind: 'split-answered' })
    expect((await w.repos.runSplitRepo.listForRun(run.id)).length).toBe(1)
  })

  test('a removed split with no answer has nothing to answer', async () => {
    const { w, run, answer } = await start()
    w.event(run.id, { found: 'removed' })
    await expect(answer()).rejects.toMatchObject({ kind: 'split-not-held' })
  })

  test('an edit with a ratio and no count before counts no shares twice', async () => {
    const { w, run, edited } = await start()
    w.jump()
    await edited()
    w.recorded()
    await expect(edited()).rejects.toMatchObject({ kind: 'split-not-held' })
    expect(await held(w, run.id)).toBe(60)
  })

  test('a take-back opens the event and pauses the run in one write', async () => {
    const { w, run, ref, row, edited } = await start()
    w.recorded()
    const answered = await edited()
    let voided: number[] = []
    if (kind === 'mr') {
      await w.repos.orderRepo.insertMany([0, 1].map((bucketIdx) => ({ runId: run.id, tradeDate: TODAY, kind: 'sell_loc' as const, bucketIdx, limitPrice: 600_000n, shares: 1, status: 'open' as const })))
      voided = w.f.orders.map((o) => o.id)
    }
    await takeBackSplit(w.repos, ref, answered.id, TODAY, AT + 1)
    expect(await w.repos.runSplitRepo.listForRun(run.id)).toEqual([])
    expect(w.f.splitEvents.events).toMatchObject([{ effectiveOn: TODAY, found: 'recorded', numerator: 2, closedAt: null, closedBy: null, voidedIds: voided }])
    expect([row.status, row.pauseCause]).toEqual(['paused', 'split'])
    expect(w.f.orders.map((o) => [o.status, o.cancelReason])).toEqual(voided.map(() => ['cancelled', 'split']))
    expect(await held(w, run.id)).toBe(30)
  })

  test('a take-back whose write fails leaves the books, the ledger, the answer and the event, and can be repeated', async () => {
    const { w, run, ref, edited } = await start()
    w.recorded()
    const answered = await edited(60, { cashInLieuCents: 500 })
    const booked = () => w.f.ledger.map((l) => l.amountCents)
    const before = booked()
    w.f.splitEvents.failOpen(run.id)
    await expect(takeBackSplit(w.repos, ref, answered.id, TODAY, AT + 1)).rejects.toThrow('refused')
    expect(await held(w, run.id)).toBe(60)
    expect(booked()).toEqual(before)
    expect((await w.repos.runSplitRepo.listForRun(run.id)).length).toBe(1)
    expect(w.f.splitEvents.events).toMatchObject([{ closedBy: 'answered' }])
    await takeBackSplit(w.repos, ref, answered.id, TODAY, AT + 2)
    expect(await held(w, run.id)).toBe(30)
    expect(booked()).toEqual(kind === 'mr' ? [...before, -500] : before)
  })

  test('an answer to a record that no pass has put on a jump\'s event stores the ratio, which a removal then shows', async () => {
    const { w, run, edited } = await start()
    w.event(run.id, { found: 'jump', numerator: null, denominator: null })
    w.recorded(TODAY, 2, 1, 'owner')
    await edited()
    expect(w.f.splitEvents.events).toMatchObject([{ found: 'recorded', numerator: 2, denominator: 1 }])
    w.f.priceSplits.length = 0
    expect(await w.dto(run)).toMatchObject({ found: 'removed', numerator: 2, denominator: 1 })
  })

  test('a take-back after a removal leaves the event open as removed', async () => {
    const { w, run, ref, edited } = await start()
    w.recorded(TODAY, 2, 1, 'owner')
    const answered = await edited()
    w.f.priceSplits.length = 0
    Object.assign(w.f.splitEvents.events[0]!, { found: 'removed', closedAt: null, closedBy: null })
    await takeBackSplit(w.repos, ref, answered.id, TODAY, AT + 1)
    expect(w.f.splitEvents.events).toMatchObject([{ found: 'removed', closedAt: null }])
    expect(await w.dto(run)).toMatchObject({ found: 'removed', question: false })
  })

  test('a take-back after a resume of the removal opens it as removed again', async () => {
    const { w, run, ref, edited } = await start()
    w.recorded(TODAY, 2, 1, 'owner')
    const answered = await edited()
    w.f.priceSplits.length = 0
    w.close(PREV, 1_201_000n)
    w.price(TODAY, 604_000n)
    Object.assign(w.f.splitEvents.events[0]!, { found: 'removed', closedAt: AT, closedBy: 'resumed' })
    await takeBackSplit(w.repos, ref, answered.id, TODAY, AT + 1)
    expect(w.f.splitEvents.events).toMatchObject([{ found: 'removed', closedAt: null }])
    expect(await w.find(run)).toMatchObject({ found: 'removed' })
  })

  test('answered by itself: a run with no shares and a known ratio, which stays paused', async () => {
    const { w, ref, row } = await start(0)
    w.recorded()
    w.event(ref.id)
    const hold = (await splitView(w.repos, ref, TODAY)).hold!
    const auto = await answerAuto(w.repos, ref, hold, TODAY, new Date(AT * 1000))
    expect(auto).toMatchObject({ kind: 'auto', sharesAfter: 0, numerator: 2 })
    expect(w.f.splitEvents.events).toMatchObject([{ closedAt: AT, closedBy: 'answered' }])
    expect([row.status, row.pauseCause]).toEqual(['paused', 'split'])
  })

  test.each(['jump', 'due'] as const)('not answered by itself without a ratio (%s)', async (source) => {
    const { w, ref } = await start(0)
    if (source === 'jump') w.jump()
    else w.due(TODAY, null, null)
    const hold = (await splitView(w.repos, ref, TODAY)).hold!
    expect(await answerAuto(w.repos, ref, hold, TODAY)).toBeNull()
    expect(await w.repos.runSplitRepo.listForRun(ref.id)).toEqual([])
  })

  test('answered by itself in the place of a "no split" that a record overtook', async () => {
    const { w, ref } = await start(0)
    w.answer(ref.id, { kind: 'none', sharesBefore: 0, sharesAfter: null })
    w.recorded()
    const hold = (await splitView(w.repos, ref, TODAY)).hold!
    await answerAuto(w.repos, ref, hold, TODAY, new Date(AT * 1000))
    expect(await w.repos.runSplitRepo.listForRun(ref.id)).toMatchObject([{ kind: 'auto' }])
  })

  describe('the fill gate', () => {
    const gate = (w: SplitWorld, run: Awaited<ReturnType<SplitWorld['run']>>, day: string) => kind === 'mr'
      ? mrSplitGate(w.repos, run.id, [day], TODAY)
      : vrSplitGate(w.repos, { ...run }, [day], TODAY)

    test.each(['pending', 'jump'] as const)('refuses a fill of the day of a %s split, not one before it', async (source) => {
      const { w, run } = await start()
      w[source]()
      await expect(gate(w, run, TODAY)).rejects.toMatchObject({ kind: 'split-held' })
      await gate(w, run, PREV)
    })

    test('lets fills in where there is nothing to answer, and stops them at a later split that is not answered', async () => {
      const { w, run } = await start()
      w.event(run.id, { effectiveOn: '2027-01-20', found: 'removed' })
      await gate(w, run, TODAY)
      w.due(PREV2)
      await expect(gate(w, run, PREV)).rejects.toMatchObject({ kind: 'split-held' })
      await gate(w, run, '2027-02-05')
    })
  })
})
