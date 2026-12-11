import { describe, expect, test } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { OLD_CLOSE, SPLIT_DAY, setup } from './split-hold-jobs-fixture'

const answer = (w: Awaited<ReturnType<typeof setup>>, runId: number, over = {}) => w.f.runSplits.runSplitRepo.insert({
  runId, ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 1, cashInLieuCents: 0, sharesBefore: 10, stateBefore: null, ...over,
})
const HELD_LINE = (id: number, name: string) => `MR run #${id} "${name}" (SOXL) is held for the split of ${SPLIT_DAY} (1-for-10). Answer on Telegram or the run's page.`

describe('the MR morning plan around a split hold', () => {
  test('a held run plans nothing, sends one question and a digest line; the next morning a digest line only', async () => {
    const w = await setup({ mr: [10] })
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.f.orders).toEqual([])
    expect(w.asked()).toHaveLength(1)
    expect(w.sent).toContain(HELD_LINE(w.mrIds[0]!, 'm1'))

    const before = w.sent.length
    w.deps.today = () => '2026-12-08'
    w.deps.fetchLastClose = async () => ({ date: SPLIT_DAY, close: 50_000n })
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.sent.slice(before)).toEqual([HELD_LINE(w.mrIds[0]!, 'm1')])
    expect(w.asked()).toHaveLength(1)
    expect(w.f.orders).toEqual([])
  })

  test('the held run keeps its stored state: not aged, nothing written', async () => {
    const w = await setup({ mr: [10] })
    await runMorningPipeline(w.deps)
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(2)
  })

  test('a run that holds no shares answers by itself, says so once and plans normally', async () => {
    const w = await setup({ mr: [0] })
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.f.runSplits.answers).toMatchObject([{ runId: w.mrIds[0], kind: 'auto', sharesAfter: 0, cashInLieuCents: 0, sharesBefore: 0 }])
    expect(w.asked()).toEqual([])
    expect(w.sent.filter((s) => s.includes('held no shares on the split'))).toHaveLength(1)
    expect(w.f.orders.map((o) => o.kind)).toEqual(['buy_loc'])
  })

  test('a calendar-only answer: the plan reads the close converted to the new terms (C9)', async () => {
    const answered = await setup({ mr: [10] })
    await answer(answered, answered.mrIds[0]!)
    await runMorningPipeline(answered.deps)
    const reference = await setup({ mr: [10], calendar: false, over: { fetchLastClose: async () => ({ date: OLD_CLOSE.date, close: 500_000n }) } })
    await runMorningPipeline(reference.deps)
    expect(answered.f.orders.map((o) => o.limitPrice)).toEqual(reference.f.orders.map((o) => o.limitPrice))
    expect(answered.f.orders.length).toBeGreaterThan(0)
  })

  test('once the provider recorded the split the stored closes are in the new terms and nothing is converted', async () => {
    const w = await setup({ mr: [10], calendar: false, over: { fetchLastClose: async () => ({ date: OLD_CLOSE.date, close: 500_000n }) } })
    w.f.priceSplits.push({ ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, source: 'provider', recordedAt: '' })
    await answer(w, w.mrIds[0]!)
    await runMorningPipeline(w.deps)
    const reference = await setup({ mr: [10], calendar: false, over: { fetchLastClose: async () => ({ date: OLD_CLOSE.date, close: 500_000n }) } })
    await runMorningPipeline(reference.deps)
    expect(w.f.orders.map((o) => o.limitPrice)).toEqual(reference.f.orders.map((o) => o.limitPrice))
  })

  test('an active and a paused run on the ticker are both asked; the paused run plans nothing', async () => {
    const w = await setup({ mr: [10, 10], paused: [1] })
    await runMorningPipeline(w.deps)
    expect(w.asked()).toHaveLength(2)
    expect(w.asked().map((s) => /run #(\d+)/.exec(s)![1])).toEqual(w.mrIds.map(String))
    expect(w.sent.filter((s) => s.startsWith('MR run #') && s.includes('is held for the split'))).toEqual([HELD_LINE(w.mrIds[0]!, 'm1')])
    expect(w.f.orders).toEqual([])
  })

  test('a paused run with no shares is answered by itself and plans nothing', async () => {
    const w = await setup({ mr: [0], paused: [0] })
    await runMorningPipeline(w.deps)
    expect(w.f.runSplits.answers.map((a) => a.kind)).toEqual(['auto'])
    expect(w.f.orders).toEqual([])
  })

  test('an answered run plans as before (no split line, the buckets aged once)', async () => {
    const w = await setup({ mr: [10] })
    await answer(w, w.mrIds[0]!)
    await runMorningPipeline(w.deps)
    expect(w.sent.some((s) => s.includes('is held'))).toBe(false)
    expect((await w.f.repos.bucketRepo.loadState(w.mrIds[0]!)).ages[1]).toBe(3)
    expect(w.f.orders.length).toBeGreaterThan(0)
  })

  test('a failing question never stops the plan of another run', async () => {
    const w = await setup({ mr: [10, 0] })
    const sends = w.deps.send
    w.deps.send = async (c, text, extra) => { if (text.includes('is held until')) throw new Error('telegram-down'); return sends(c, text, extra) }
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.f.orders.length).toBeGreaterThan(0)
  })
})
