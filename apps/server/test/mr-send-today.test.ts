import { describe, expect, test } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { answerSplit, findSplitRun, takeBackSplit } from '../src/domain/run-split-answer'
import { sendMrToday } from '../src/pipeline/mr-send-today'
import { SPLIT_DAY, mondayAt, setup, type World } from './split-hold-jobs-fixture'

const SENT = { kind: 'sent', same: false } as const
const none = (why: 'after-close' | 'not-trading' | 'before-morning' | 'no-close' | 'inactive' | 'already-out') => ({ kind: 'none' as const, why })

/** The run answered through the service, as a press or the web would. */
async function answerNow(w: World, runId: number, kind: 'confirmed' | 'none' = 'confirmed') {
  const run = (await findSplitRun(w.f.repos, runId))!
  return answerSplit(w.f.repos, run, { effectiveOn: SPLIT_DAY, kind, sharesBefore: 10 }, w.deps.today(), 0)
}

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
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(SENT)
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
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(none('after-close'))
    expect(JSON.stringify(w.f.orders, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(snapshot)
    expect(w.sent.length).toBe(sent)
  })

  test('on an early-close day the window ends at its 13:00 close', async () => {
    const w = await planned(new Date('2026-12-24T18:30:00Z'))
    await answerNow(w, w.mrIds[0]!)
    w.deps.today = () => '2026-12-24'
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(none('after-close'))
  })

  test('before the morning job the morning plans it, and on a day the market is closed nothing happens', async () => {
    const early = await planned(mondayAt('11:00'))
    await answerNow(early, early.mrIds[0]!)
    expect(await sendMrToday(early.deps, early.mrIds[0]!)).toEqual(none('before-morning'))
    const weekend = await planned(mondayAt('15:00'))
    await answerNow(weekend, weekend.mrIds[0]!)
    weekend.deps.today = () => '2026-12-12'
    expect(await sendMrToday(weekend.deps, weekend.mrIds[0]!)).toEqual(none('not-trading'))
  })

  test('a run that is still held plans nothing', async () => {
    const w = await planned(mondayAt('15:00'))
    const count = w.f.orders.length
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(none('inactive'))
    expect(w.f.orders).toHaveLength(count)
    expect(w.f.orders.every((o) => o.status === 'open')).toBe(true)
  })

  test('a run held at the morning (nothing planned today) is planned and aged once by the answer', async () => {
    const w = await setup({ mr: [10], now: mondayAt('15:00') })
    await runMorningPipeline(w.deps)
    expect(w.f.orders).toEqual([])
    await answerNow(w, w.mrIds[0]!)
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(SENT)
    expect(w.f.orders.map((o) => o.status)).toEqual(['open', 'open'])
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(SENT)
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
  })

  test('held at 07:30, confirmed at 10:00 and re-planned (aged once): the take-back is allowed, restores the state aged once and cancels the orders; a new answer plans without ageing again', async () => {
    const w = await setup({ mr: [10], now: mondayAt('15:00') })
    await runMorningPipeline(w.deps)
    const id = w.mrIds[0]!
    const answered = await answerNow(w, id)
    expect(await sendMrToday(w.deps, id)).toEqual(SENT)
    expect((await w.f.repos.bucketRepo.loadState(id)).ages[1]).toBe(3)
    await takeBackSplit(w.f.repos, (await findSplitRun(w.f.repos, id))!, answered.id, w.deps.today(), 0)
    const state = await w.f.repos.bucketRepo.loadState(id)
    expect(state.ages[1]).toBe(3)
    expect(state.buckets[1]!.shares).toBe(10)
    expect(w.f.orders.filter((o) => o.runId === id).map((o) => [o.status, o.cancelReason])).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    await answerNow(w, id)
    expect(await sendMrToday(w.deps, id)).toEqual(SENT)
    expect((await w.f.repos.bucketRepo.loadState(id)).ages[1]).toBe(3)
    expect(w.f.orders.filter((o) => o.runId === id && o.status === 'open')).toHaveLength(2)
  })

  test('a no-split answer leaves the day\'s open orders as they are', async () => {
    const w = await planned(mondayAt('15:00'))
    const count = w.f.orders.length
    await answerNow(w, w.mrIds[0]!, 'none')
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(none('already-out'))
    expect(w.f.orders).toHaveLength(count)
    expect(w.f.orders.every((o) => o.status === 'open')).toBe(true)
  })

  test('a paused run is not planned', async () => {
    const w = await planned(mondayAt('15:00'))
    await answerNow(w, w.mrIds[0]!)
    await w.f.repos.runRepo.updateStatus(w.mrIds[0]!, 'paused')
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(none('inactive'))
  })

  test('a run with no close to plan from says so', async () => {
    const w = await setup({ mr: [10], calendar: false, now: mondayAt('15:00'), over: { fetchLastClose: async () => ({ date: '2026-11-02', close: 50_000n }) } })
    expect(await sendMrToday(w.deps, w.mrIds[0]!)).toEqual(none('no-close'))
    expect(w.f.orders).toEqual([])
  })
})
