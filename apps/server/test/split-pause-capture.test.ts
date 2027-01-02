import { describe, expect, it } from 'bun:test'
import type { PauseStrategy } from '../src/domain/split-open'
import { makeCaptureRouting, type CaptureEvent } from '../src/wire/capture-route'
import { PNG_B64, staticVision } from './wire-capture-fakes'
import { fill, visionOf } from './capture-route-ib-fixture'
import { quietConsole } from './split-events-fixture'
import { HALVED, PREV, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

// A split's pause never changes the books: the screenshot of a fill is still taken in, as his message asks for it.
quietConsole()

const KINDS = ['mr', 'vr', 'ib'] as const

/** One run of the strategy, paused by the recorded 2 for 1 of TODAY at 10:00; `own`: he pauses it himself instead. */
async function paused(kind: PauseStrategy, own = false) {
  const x = allWorld('10:00')
  const run = await x.run(kind)
  x.stored()
  if (own) {
    expect((await x.req('PATCH', `/${kind}/runs/${run.id}`, { status: 'paused' })).status).toBe(200)
    return { x, run }
  }
  x.provider.close = HALVED
  x.provider.listed = [SPLIT]
  await x.deps.recordSplits!('TQQQ', [SPLIT])
  expect(await x.status(run.id)).toBe('paused')
  return { x, run }
}

/** A screenshot of one buy of the day, scoped to the strategy. */
async function capture(x: AllWorld, kind: PauseStrategy, date: string) {
  const events: CaptureEvent[] = []
  const route = makeCaptureRouting({
    maskScreenshots: false, repos: x.w.repos, getVision: staticVision(), today: () => TODAY,
    fetchImpl: visionOf([fill('TQQQ', { date, price: '118.00' })]),
  })
  await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: kind }, async (e) => { events.push(e) })
  return events
}

/** What was planned or sent: nothing of it may change with the screenshot. */
const planned = async (x: AllWorld, runId: number) => ({
  sent: x.sent.length,
  orders: await x.w.repos.orderRepo.listForRun(runId, TODAY),
  cycle: (await x.w.repos.vrCycleRepo.latest(runId))?.seq,
  parts: await x.w.repos.ibDayPlanRepo.full(runId, TODAY),
})

/** Confirms the waiting row as the Pending tab does, and answers why it was refused, or null. */
async function confirm(x: AllWorld, kind: PauseStrategy, runId: number): Promise<string | null> {
  if (kind === 'mr') {
    const [row] = (await x.req('GET', '/mr/pending')).body
    const res = await x.req('POST', `/mr/pending/${row.id}/confirm`, {})
    return res.status === 200 ? null : res.body.error
  }
  const { groups } = (await x.req('GET', `/${kind}/runs/${runId}/pending/view`)).body
  const res = await x.req('POST', `/${kind}/runs/${runId}/pending/confirm-checked`, {
    accept: null,
    groups: groups.map((g: any) => ({
      day: g.day, side: g.side, version: g.version, settle: null, delete: [], keep: [],
      take: g.lines.flatMap((l: any) => (l.left ? [{ key: l.left.key }] : [])),
    })),
  })
  expect(res.status).toBe(200)
  const [day] = res.body.days
  return day.booked === 1 ? null : day.refused[0].error
}

const waiting = async (x: AllWorld, kind: PauseStrategy, runId: number) => (
  kind === 'mr' ? x.w.repos.pendingRepo.listPending()
    : kind === 'vr' ? x.w.repos.vrPendingRepo.listForRun(runId, 'pending') : x.w.repos.ibPendingRepo.listForRun(runId, 'pending')
)
const booked = async (x: AllWorld, kind: PauseStrategy, runId: number) => (
  (await (kind === 'mr' ? x.w.repos.fillRepo : kind === 'vr' ? x.w.repos.vrFillRepo : x.w.repos.ibFillRepo).listForRun(runId))
    .filter((f) => f.shares === 3).map((f) => f.filledOn)
)

describe('a run a split paused takes a screenshot', () => {
  it.each(KINDS)('%s: it waits in Pending for the run, and a fill before the split is booked by the confirm', async (kind) => {
    const { x, run } = await paused(kind)
    const before = await planned(x, run.id)
    const events = await capture(x, kind, PREV)
    expect(events.map((e) => 'runId' in e && e.runId)).toEqual([run.id])
    expect(await waiting(x, kind, run.id)).toHaveLength(1)
    expect(await confirm(x, kind, run.id)).toBeNull()
    expect(await booked(x, kind, run.id)).toEqual([PREV])
    expect(await x.status(run.id)).toBe('paused')
    expect(await planned(x, run.id)).toEqual(before)
  })

  // IB has no split gate on a fill: its books are replayed from the fills and the splits.
  it.each(['mr', 'vr'] as const)('%s: a fill of the split\'s day is refused by the split gate until he answers', async (kind) => {
    const { x, run } = await paused(kind)
    const before = await planned(x, run.id)
    await capture(x, kind, TODAY)
    expect(await waiting(x, kind, run.id)).toHaveLength(1)
    expect(await confirm(x, kind, run.id)).toBe('split-held')
    expect(await booked(x, kind, run.id)).toEqual([])
    expect(await waiting(x, kind, run.id)).toHaveLength(1)
    expect(await planned(x, run.id)).toEqual(before)

    const answer = { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 }
    expect((await x.req('POST', `/runs/${run.id}/split-answers`, answer)).status).toBe(201)
    expect(await confirm(x, kind, run.id)).toBeNull()
    expect(await booked(x, kind, run.id)).toEqual([TODAY])
  })

  it('ib: a fill of the split\'s day is booked', async () => {
    const { x, run } = await paused('ib')
    const before = await planned(x, run.id)
    await capture(x, 'ib', TODAY)
    expect(await confirm(x, 'ib', run.id)).toBeNull()
    expect(await booked(x, 'ib', run.id)).toEqual([TODAY])
    expect(await x.status(run.id)).toBe('paused')
    expect(await planned(x, run.id)).toEqual(before)
  })

  it.each(KINDS)('%s: a run he paused himself is still no candidate', async (kind) => {
    const { x } = await paused(kind, true)
    expect(await capture(x, kind, PREV)).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: kind }])
  })
})
