import { describe, expect, test } from 'bun:test'
import { answerSplit, findSplitRun } from '../src/domain/run-split-answer'
import { sendVrToday } from '../src/pipeline/vr-send-today'
import { createApp } from '../src/http/app'
import { loginAs, makeDeps } from './http-fakes'
import { SPLIT_DAY, mondayAt, setup } from './split-morning-fixture'
import { TODAY, vrSplitFixture } from './vr-split-fixture'
import { buy, cycle1, openCycle } from './vr-day-fixture'

const SENT = { kind: 'sent', same: false } as const
const SAME = { kind: 'sent', same: true } as const
const STEP_DUE = { kind: 'none', why: 'step-due' } as const

describe('the VR ladder after an answer', () => {
  async function answered(kind: 'confirmed' | 'none' = 'confirmed', o: { time?: string; start?: string } = {}) {
    const now = mondayAt(o.time ?? '15:00')
    const w = await setup({ vr: true, now, over: { fetchLastClose: async () => ({ date: '2026-12-04', close: 500_000n }) } })
    await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
    await openCycle(w.f, cycle1(w.vrId, { scheduledStart: o.start ?? '2026-12-01', startDate: o.start ?? '2026-12-01' }))
    const run = (await findSplitRun(w.f.repos, w.vrId))!
    await answerSplit(w.f.repos, run, { effectiveOn: SPLIT_DAY, kind, sharesBefore: 100 }, w.deps.today(), Math.floor(now.getTime() / 1000))
    return w
  }

  test('sends the current cycle once in the new terms', async () => {
    const w = await answered()
    expect(await sendVrToday(w.deps, w.vrId)).toEqual(SENT)
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]).toContain('VR cycle 1')
    expect(w.sent[0]).toContain('Shares: 10  Pool:')
    expect(w.sent[0]).toContain('Last close: $500.00')
    expect(w.sent[0]).toContain('Sell 4 rungs, 1 sh each:')
  })

  test('the cycle sent again after an answer is recorded', async () => {
    const w = await answered()
    w.f.vr.dayNotices.clear()
    expect(await sendVrToday(w.deps, w.vrId)).toEqual(SENT)
    expect(await w.f.repos.vrDayNoticeRepo.has(w.vrId, '2026-12-01', 'vr-cycle')).toBe(true)
  })

  test('after "no split" the ladder goes again, as nothing changed', async () => {
    const w = await answered('none')
    expect(await sendVrToday(w.deps, w.vrId)).toEqual(SAME)
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]).toStartWith('Nothing changed. Place again only what you cancelled.\n')
    expect(w.sent[0]).toContain('Shares: 100  Pool:')
  })

  test('an answer on a held due day opens the next cycle instead of re-sending the old ladder', async () => {
    const w = await answered('confirmed', { start: '2026-11-23' })
    expect(await sendVrToday(w.deps, w.vrId)).toEqual(SENT)
    expect(w.f.vr.cycles).toHaveLength(2)
    expect(w.f.vr.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-07', scheduledStart: '2026-12-07', openShares: 10 })
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]).toContain('VR cycle 2')
    expect(w.sent[0]).not.toContain('VR cycle 1')
    expect(await sendVrToday(w.deps, w.vrId)).toEqual(SENT)
    expect(w.f.vr.cycles).toHaveLength(2)
  })

  test('a no-split answer on a held due day opens the next cycle too, within the window only', async () => {
    const w = await answered('none', { start: '2026-11-23' })
    expect(await sendVrToday(w.deps, w.vrId)).toEqual(SENT)
    expect(w.f.vr.cycles).toHaveLength(2)
    expect(w.f.vr.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-07', scheduledStart: '2026-12-07', openShares: 100 })
    expect(w.sent).toHaveLength(1)
    expect(w.sent[0]).toContain('VR cycle 2')
    for (const time of ['11:00', '21:30']) {
      const late = await answered('none', { start: '2026-11-23', time })
      expect(await sendVrToday(late.deps, late.vrId)).toEqual(STEP_DUE)
      expect(late.f.vr.cycles).toHaveLength(1)
      expect(late.sent).toEqual([])
    }
  })

  test('outside 07:30 to 16:00 New York a due cycle is left to the morning job: nothing is opened or sent', async () => {
    for (const time of ['11:00', '21:30']) {
      const w = await answered('confirmed', { start: '2026-11-23', time })
      expect(await sendVrToday(w.deps, w.vrId)).toEqual(STEP_DUE)
      expect(w.f.vr.cycles).toHaveLength(1)
      expect(w.sent).toEqual([])
    }
  })

  test('a due step held by a waiting fill is not answered as sent', async () => {
    const w = await answered('confirmed', { start: '2026-11-23' })
    await w.f.repos.vrPendingRepo.insertMany([{
      runId: w.vrId, captureId: 1, side: 'buy', shares: 1, price: 500_000n, fee: null, filledOn: '2026-12-04', dateRead: true, dupPrice: null, orderPrice: null,
    }])
    expect(await sendVrToday(w.deps, w.vrId)).toEqual(STEP_DUE)
    expect(w.f.vr.cycles).toHaveLength(1)
    expect(w.sent.some((s) => s.includes('VR cycle'))).toBe(false)
  })

  test('a run with no cycle waits for the morning step, and a paused or unknown one is inactive', async () => {
    const open = await answered()
    open.f.vr.cycles.length = 0
    expect(await sendVrToday(open.deps, open.vrId)).toEqual(STEP_DUE)
    const paused = await answered()
    paused.f.vr.runs[0]!.status = 'paused'
    expect(await sendVrToday(paused.deps, paused.vrId)).toEqual({ kind: 'none', why: 'inactive' })
    expect(await sendVrToday(paused.deps, 999)).toEqual({ kind: 'none', why: 'inactive' })
    expect([open.sent, paused.sent]).toEqual([[], []])
  })
})

describe('the VR ladder after he deleted the fills of the split\'s day to answer', () => {
  test('deleted-fills, as for mean reversion', async () => {
    const x = await vrSplitFixture()
    expect((await x.bookFill('sell', 33, '102.34', TODAY)).status).toBe(201)
    x.w.recorded()
    await x.pause()
    expect(await x.event()).toMatchObject({ hadFills: true })
    const app = createApp({ ...makeDeps(x.f), today: x.deps.today, now: x.deps.now })
    const fillId = x.f.vr.fills.at(-1)!.id
    expect((await app.request(`/api/vr/runs/${x.runId}/fills/${fillId}`, { method: 'DELETE', headers: await loginAs(app) })).status).toBeLessThan(300)
    await x.confirm()
    expect(await x.send()).toEqual({ kind: 'none', why: 'deleted-fills' })
    expect(x.sent).toEqual([])
  })
})
