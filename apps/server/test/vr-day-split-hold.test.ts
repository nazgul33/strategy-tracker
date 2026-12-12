import { describe, expect, test } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { SPLIT_DAY, setup } from './split-hold-jobs-fixture'
import { buy, cycle1, openCycle } from './vr-day-fixture'

const OLD_VR_CLOSE = { date: '2026-12-04', close: 500_000n } // $50.00 in the old terms
const world = (over: Parameters<typeof setup>[0] = {}) => setup({ vr: true, calendar: true, ...over, over: { fetchLastClose: async () => OLD_VR_CLOSE } })
type World = Awaited<ReturnType<typeof world>>

async function holding(w: World) {
  await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
  await openCycle(w.f, cycle1(w.vrId))
}
const answer = (w: World, over = {}) => w.f.runSplits.runSplitRepo.insert({
  runId: w.vrId, ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 10, cashInLieuCents: 0, sharesBefore: 100, stateBefore: null, ...over,
})
const HELD_LINE = (id: number) => `VR run #${id} "Q" (SOXL) is held for the split of ${SPLIT_DAY} (1-for-10). Answer on Telegram or the run's page.`

describe('the VR cycle step around a split hold', () => {
  test('a held run opens no cycle and sends one question and a held line; the next morning only the line', async () => {
    const w = await world()
    await holding(w)
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.f.vr.cycles).toHaveLength(1)
    expect(w.asked()).toHaveLength(1)
    expect(w.sent).toContain(HELD_LINE(w.vrId))
    expect(w.sent.some((s) => s.includes('VR cycle'))).toBe(false)

    const before = w.sent.length
    w.deps.today = () => '2026-12-08'
    await runMorningPipeline(w.deps)
    expect(w.sent.slice(before)).toEqual([HELD_LINE(w.vrId)])
    expect(w.asked()).toHaveLength(1)
    expect(w.f.vr.cycles).toHaveLength(1)
  })

  test('a second morning run the same day sends the held line once; the next day sends it again', async () => {
    const w = await world()
    await holding(w)
    await runMorningPipeline(w.deps)
    await runMorningPipeline(w.deps)
    expect(w.sent.filter((s) => s === HELD_LINE(w.vrId))).toHaveLength(1)
    expect(await w.f.repos.vrDayNoticeRepo.has(w.vrId, '2026-12-07', 'vr-split-held')).toBe(true)
    w.deps.today = () => '2026-12-08'
    await runMorningPipeline(w.deps)
    expect(w.sent.filter((s) => s === HELD_LINE(w.vrId))).toHaveLength(2)
  })

  test('a held run never warns about a missing close', async () => {
    const w = await world({ over: { fetchLastClose: async () => { throw new Error('provider down') } } })
    await holding(w)
    expect(await runMorningPipeline(w.deps)).toBe('sent')
    expect(w.sent.some((s) => s.includes('market data error'))).toBe(false)
    expect(w.sent).toContain(HELD_LINE(w.vrId))
  })

  test('after an answer the cycle opens from the new shares and the converted close, and the ladder is in the new lots', async () => {
    const w = await world()
    await holding(w)
    await answer(w)
    // the fakes stamp every cycle row 2026-11-15: the answer is dated before the cycle the job opens, as it is in the database
    w.f.runSplits.answers[0]!.createdAt = '2026-11-10 00:00:00'
    await runMorningPipeline(w.deps)
    expect(w.f.vr.cycles).toHaveLength(2)
    expect(w.f.vr.cycles[1]).toMatchObject({ seq: 2, openShares: 10, prevClose: 5_000_000n })
    const message = w.sent.find((s) => s.includes('VR cycle 2'))!
    expect(message).toContain('Shares: 10')
    expect(message).toContain('Last close: $500.00')
    expect(w.sent.some((s) => s.includes('is held'))).toBe(false)
  })

  test('a run that holds no shares answers by itself, says so, and gets the buy instruction at the converted close', async () => {
    const w = await world()
    await runMorningPipeline(w.deps)
    expect(w.f.runSplits.answers).toMatchObject([{ runId: w.vrId, kind: 'auto', sharesAfter: 0, sharesBefore: 0 }])
    expect(w.asked()).toEqual([])
    expect(w.sent.filter((s) => s.includes('held no shares on the split'))).toHaveLength(1)
    expect(w.sent.some((s) => s.includes('VR buy instruction') && s.includes('Last close: $500.00') && s.includes('Buy 10 sh'))).toBe(true)
  })

  test('a paused VR run is asked too and gets nothing else', async () => {
    const w = await world()
    await holding(w)
    w.f.vr.runs.find((r) => r.id === w.vrId)!.status = 'paused'
    await runMorningPipeline(w.deps)
    expect(w.asked()).toHaveLength(1)
    expect(w.sent.filter((s) => s.includes(`VR run #${w.vrId}`) && s.includes('is held for the split'))).toEqual([])
    expect(w.f.vr.cycles).toHaveLength(1)
  })
})
