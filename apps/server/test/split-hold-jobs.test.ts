import { describe, expect, test } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { answerSplit, findSplitRun, takeBackSplit } from '../src/domain/run-split-answer'
import { makeAfterSplitAnswer, makeSplitHoldStart, planMrAfterSplitAnswer, sendVrLadderAgain } from '../src/pipeline/split-hold-jobs'
import type { RecordedContext } from '../src/market/splits'
import { SPLIT_DAY, mondayAt, setup, type World } from './split-hold-jobs-fixture'
import { buy, cycle1, openCycle } from './vr-day-fixture'

const SPLIT = { ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10 }
const QUIET: RecordedContext = { replacedOwner: false, refreshed: true, announce: false, alone: false, older: [], amendedFrom: null }

/** The run answered through the service, as a press or the web would. */
async function answerNow(w: World, runId: number, kind: 'confirmed' | 'none' = 'confirmed') {
  const run = (await findSplitRun(w.f.repos, runId))!
  return answerSplit(w.f.repos, run, { effectiveOn: SPLIT_DAY, kind, sharesBefore: 10 }, w.deps.today())
}

describe('the recorder step of a recorded split', () => {
  test('a quietly recorded split still asks every MR and VR run on the ticker, active or paused', async () => {
    const w = await setup({ mr: [10, 10], paused: [1], vr: true, calendar: false })
    await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.asked()).toHaveLength(3)
    await makeSplitHoldStart(w.deps)(SPLIT, { ...QUIET, announce: true })
    expect(w.asked()).toHaveLength(3)
  })

  test('a run answered by itself in the recorder step has the day planned again (MR), and an asked run is not re-planned', async () => {
    const w = await setup({ mr: [0, 10], calendar: false, now: mondayAt('15:00') })
    await runMorningPipeline(w.deps)
    const [empty, holding] = w.mrIds as [number, number]
    const mine = (id: number) => w.f.orders.filter((o) => o.runId === id)
    const first = mine(empty).length
    expect(first).toBeGreaterThan(0)
    const heldOrders = mine(holding).length
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[empty, 'auto']])
    expect(mine(empty).slice(0, first).map((o) => [o.status, o.cancelReason])).toEqual(Array(first).fill(['cancelled', 'split']))
    expect(mine(empty).slice(first).map((o) => o.status)).toEqual(Array(first).fill('open'))
    expect(mine(holding)).toHaveLength(heldOrders)
  })

  test('another ticker and a closed run are not asked; a run that holds nothing answers by itself', async () => {
    const w = await setup({ mr: [10, 0], calendar: false })
    await w.f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'AAPL', name: 'a', poolCents: 1, costPpm: 0, initialRunState: (await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)) })
    w.f.runs[0]!.status = 'closed'
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.asked()).toEqual([])
    expect(w.f.runSplits.answers.map((a) => [a.runId, a.kind])).toEqual([[w.mrIds[1], 'auto']])
  })

  test('the morning job and the recorder step racing send one question', async () => {
    const w = await setup({ mr: [10], calendar: false })
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    await Promise.all([runMorningPipeline(w.deps), makeSplitHoldStart(w.deps)(SPLIT, QUIET)])
    expect(w.asked()).toHaveLength(1)
    expect(w.f.notifications.filter((n) => n.text.includes('is held until you answer'))).toHaveLength(1)
  })

  test('a step that fails for one run goes on with the others', async () => {
    const w = await setup({ mr: [10, 10], calendar: false })
    w.f.priceSplits.push({ ...SPLIT, source: 'provider', recordedAt: '' })
    const list = w.f.repos.runSplitRepo.listForRun
    w.f.repos.runSplitRepo.listForRun = async (id) => { if (id === w.mrIds[0]) throw new Error('db-down'); return list(id) }
    await makeSplitHoldStart(w.deps)(SPLIT, QUIET)
    expect(w.asked()).toHaveLength(1)
  })
})

describe('the day\'s orders after an answer', () => {
  async function planned(now: Date, shares = 10) {
    const w = await setup({ mr: [shares], calendar: false, now })
    await runMorningPipeline(w.deps)
    w.f.cal.seed([{ ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10 }])
    return w
  }

  test('an answer at 10:00 cancels the two open orders with reason split and plans again, the ages unchanged', async () => {
    const w = await planned(mondayAt('15:00'))
    const first = w.f.orders.filter((o) => o.runId === w.mrIds[0])
    expect(first.map((o) => o.status)).toEqual(['open', 'open'])
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
    await answerNow(w, w.mrIds[0]!)
    const before = w.sent.length
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('planned')
    const all = w.f.orders.filter((o) => o.runId === w.mrIds[0])
    expect(all.slice(0, 2).map((o) => [o.status, o.cancelReason])).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    const second = all.slice(2)
    expect(second.map((o) => o.status)).toEqual(['open', 'open'])
    expect(second.map((o) => o.kind)).toEqual(first.map((o) => o.kind))
    expect(second.every((o, i) => o.limitPrice !== first[i]!.limitPrice)).toBe(true)
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
    expect(w.sent.length).toBe(before + 1)
  })

  test('at 17:00 nothing is written: after-close', async () => {
    const w = await planned(mondayAt('22:00'))
    await answerNow(w, w.mrIds[0]!)
    const snapshot = JSON.stringify(w.f.orders, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
    const sent = w.sent.length
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('after-close')
    expect(JSON.stringify(w.f.orders, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(snapshot)
    expect(w.sent.length).toBe(sent)
  })

  test('on an early-close day the window ends at its 13:00 close', async () => {
    const w = await planned(new Date('2026-12-24T18:30:00Z'))
    await answerNow(w, w.mrIds[0]!)
    w.deps.today = () => '2026-12-24'
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('after-close')
  })

  test('before the morning job the morning plans it, and on a day the market is closed nothing happens', async () => {
    const early = await planned(mondayAt('11:00'))
    await answerNow(early, early.mrIds[0]!)
    expect(await planMrAfterSplitAnswer(early.deps, early.mrIds[0]!)).toBe('before-morning')
    const weekend = await planned(mondayAt('15:00'))
    await answerNow(weekend, weekend.mrIds[0]!)
    weekend.deps.today = () => '2026-12-12'
    expect(await planMrAfterSplitAnswer(weekend.deps, weekend.mrIds[0]!)).toBe('not-trading')
  })

  test('a run that is still held plans nothing', async () => {
    const w = await planned(mondayAt('15:00'))
    const count = w.f.orders.length
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('held')
    expect(w.f.orders).toHaveLength(count)
    expect(w.f.orders.every((o) => o.status === 'open')).toBe(true)
  })

  test('a run held at the morning (nothing planned today) is planned and aged once by the answer', async () => {
    const w = await setup({ mr: [10], now: mondayAt('15:00') })
    await runMorningPipeline(w.deps)
    expect(w.f.orders).toEqual([])
    await answerNow(w, w.mrIds[0]!)
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('planned')
    expect(w.f.orders.map((o) => o.status)).toEqual(['open', 'open'])
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('planned')
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
  })

  test('held at 07:30, confirmed at 10:00 and re-planned (aged once): the take-back is allowed, restores the state aged once and cancels the orders; a new answer plans without ageing again', async () => {
    const w = await setup({ mr: [10], now: mondayAt('15:00') })
    await runMorningPipeline(w.deps)
    const id = w.mrIds[0]!
    const answered = await answerNow(w, id)
    expect(await planMrAfterSplitAnswer(w.deps, id)).toBe('planned')
    expect((await w.f.repos.bucketRepo.loadState(id)).ages[1]).toBe(3)
    await takeBackSplit(w.f.repos, (await findSplitRun(w.f.repos, id))!, answered.id, w.deps.today())
    const state = await w.f.repos.bucketRepo.loadState(id)
    expect(state.ages[1]).toBe(3)
    expect(state.buckets[1]!.shares).toBe(10)
    expect(w.f.orders.filter((o) => o.runId === id).map((o) => [o.status, o.cancelReason])).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    await answerNow(w, id)
    expect(await planMrAfterSplitAnswer(w.deps, id)).toBe('planned')
    expect((await w.f.repos.bucketRepo.loadState(id)).ages[1]).toBe(3)
    expect(w.f.orders.filter((o) => o.runId === id && o.status === 'open')).toHaveLength(2)
  })

  test('a no-split answer leaves the day\'s open orders as they are', async () => {
    const w = await planned(mondayAt('15:00'))
    const count = w.f.orders.length
    await answerNow(w, w.mrIds[0]!, 'none')
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('unchanged')
    expect(w.f.orders).toHaveLength(count)
    expect(w.f.orders.every((o) => o.status === 'open')).toBe(true)
  })

  test('a paused run is not planned', async () => {
    const w = await planned(mondayAt('15:00'))
    await answerNow(w, w.mrIds[0]!)
    await w.f.repos.runRepo.updateStatus(w.mrIds[0]!, 'paused')
    expect(await planMrAfterSplitAnswer(w.deps, w.mrIds[0]!)).toBe('inactive')
  })
})

describe('the VR ladder after an answer', () => {
  async function answered(kind: 'confirmed' | 'none' = 'confirmed', o: { time?: string; start?: string } = {}) {
    const w = await setup({ vr: true, now: mondayAt(o.time ?? '15:00'), over: { fetchLastClose: async () => ({ date: '2026-12-04', close: 500_000n }) } })
    await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
    await openCycle(w.f, cycle1(w.vrId, { scheduledStart: o.start ?? '2026-12-01', startDate: o.start ?? '2026-12-01' }))
    const run = (await findSplitRun(w.f.repos, w.vrId))!
    await answerSplit(w.f.repos, run, { effectiveOn: SPLIT_DAY, kind, sharesBefore: 100 }, w.deps.today())
    return w
  }

  test('sends the current cycle once in the new terms', async () => {
    const w = await answered()
    expect(await sendVrLadderAgain(w.deps, w.vrId)).toBe(true)
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]).toContain('VR cycle 1')
    expect(w.sent[0]).toContain('Shares: 10  Pool:')
    expect(w.sent[0]).toContain('Last close: $500.00')
    expect(w.sent[0]).toContain('Sell 4 rungs, 1 sh each:')
  })

  test('the cycle sent again after an answer is recorded', async () => {
    const w = await answered()
    w.f.vr.dayNotices.clear()
    expect(await sendVrLadderAgain(w.deps, w.vrId)).toBe(true)
    expect(await w.f.repos.vrDayNoticeRepo.has(w.vrId, '2026-12-01', 'vr-cycle')).toBe(true)
  })

  test('an answer on a held due day opens the next cycle instead of re-sending the old ladder', async () => {
    const w = await answered('confirmed', { start: '2026-11-23' })
    expect(await sendVrLadderAgain(w.deps, w.vrId)).toBe(true)
    expect(w.f.vr.cycles).toHaveLength(2)
    expect(w.f.vr.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-07', scheduledStart: '2026-12-07', openShares: 10 })
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]).toContain('VR cycle 2')
    expect(w.sent[0]).not.toContain('VR cycle 1')
    expect(await sendVrLadderAgain(w.deps, w.vrId)).toBe(true)
    expect(w.f.vr.cycles).toHaveLength(2)
  })

  test('a no-split answer on a held due day opens the next cycle too, within the window only', async () => {
    const w = await answered('none', { start: '2026-11-23' })
    expect(await sendVrLadderAgain(w.deps, w.vrId)).toBe(true)
    expect(w.f.vr.cycles).toHaveLength(2)
    expect(w.f.vr.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-07', scheduledStart: '2026-12-07', openShares: 100 })
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]).toContain('VR cycle 2')
    for (const time of ['11:00', '21:30']) {
      const late = await answered('none', { start: '2026-11-23', time })
      expect(await sendVrLadderAgain(late.deps, late.vrId)).toBe(false)
      expect(late.f.vr.cycles).toHaveLength(1)
      expect(late.sent).toEqual([])
    }
  })

  test('outside 07:30 to 16:00 New York a due cycle is left to the morning job: nothing is opened or sent', async () => {
    for (const time of ['11:00', '21:30']) {
      const w = await answered('confirmed', { start: '2026-11-23', time })
      expect(await sendVrLadderAgain(w.deps, w.vrId)).toBe(false)
      expect(w.f.vr.cycles).toHaveLength(1)
      expect(w.sent).toEqual([])
    }
  })

  test('a no-split answer, a run with no cycle and a paused run send nothing', async () => {
    const none = await answered('none')
    expect(await sendVrLadderAgain(none.deps, none.vrId)).toBe(false)
    const open = await answered()
    open.f.vr.cycles.length = 0
    expect(await sendVrLadderAgain(open.deps, open.vrId)).toBe(false)
    const paused = await answered()
    paused.f.vr.runs[0]!.status = 'paused'
    expect(await sendVrLadderAgain(paused.deps, paused.vrId)).toBe(false)
    expect([none.sent, open.sent, paused.sent]).toEqual([[], [], []])
  })

  test('makeAfterSplitAnswer sends the ladder for a VR run, plans an MR run, and ignores an unknown run', async () => {
    const w = await answered()
    await makeAfterSplitAnswer(w.deps)(w.vrId)
    expect(w.sent.filter((s) => s.includes('VR cycle 1'))).toHaveLength(1)
    await makeAfterSplitAnswer(w.deps)(424242)
    expect(w.sent).toHaveLength(1)

    const mr = await setup({ mr: [10], now: mondayAt('15:00') })
    await runMorningPipeline(mr.deps)
    await answerNow(mr, mr.mrIds[0]!)
    await makeAfterSplitAnswer(mr.deps)(mr.mrIds[0]!)
    expect(mr.f.orders.filter((o) => o.status === 'open')).toHaveLength(2)
    expect(mr.f.orders.filter((o) => o.cancelReason === 'split')).toHaveLength(0)
  })
})
