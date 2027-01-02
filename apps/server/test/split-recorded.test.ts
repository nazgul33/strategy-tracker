import { describe, expect, it } from 'bun:test'
import type { NewPriceSplit } from '../src/domain/repo-types'
import { makeSplitPauseStart, makeWaitingAfterSplit } from '../src/pipeline/split-recorded'
import { ctxOf } from './recorded-ctx'
import { quietConsole } from './split-events-fixture'
import { jumpFixture } from './split-jump-fixture'
import { TODAY, type SplitWorld } from './split-open-fixture'

quietConsole()

const SPLIT: NewPriceSplit = { ticker: 'TQQQ', effectiveOn: TODAY, numerator: 2, denominator: 1 }

const rows = (w: SplitWorld, runId: number) => w.repos.orderRepo.insertMany((['buy_loc', 'sell_loc'] as const).map((kind, bucketIdx) => (
  { runId, tradeDate: TODAY, kind, bucketIdx, limitPrice: 612_000n, shares: 14, status: 'open' as const }
)))
const cancelRows = async (w: SplitWorld, runId: number, reason: string) => {
  for (const o of await w.repos.orderRepo.listForRun(runId, TODAY)) await w.repos.orderRepo.setStatus(o.id, 'cancelled', reason)
}

function waiting() {
  const x = jumpFixture()
  const sent: number[] = []
  const step = makeWaitingAfterSplit(x.deps, async (_deps, runId) => { sent.push(runId); return { kind: 'sent', same: false } })
  return { ...x, sent, after: () => step(SPLIT, ctxOf(false)) }
}

describe('makeSplitPauseStart', () => {
  it('a recorded split pauses each run and sends no orders by itself', async () => {
    const x = jumpFixture()
    const runs = [await x.w.run('mr'), await x.w.run('vr'), await x.w.run('ib')]
    x.w.recorded()
    await makeSplitPauseStart(x.deps)(SPLIT, ctxOf(false, { announce: false }))
    for (const run of runs) {
      expect(await x.events(run)).toMatchObject([{ effectiveOn: TODAY, found: 'recorded', closedAt: null }])
      expect(await x.status(run)).toBe('paused')
    }
    expect(await x.w.repos.orderRepo.listForRun(runs[0]!.id)).toEqual([])
    expect(await x.w.repos.ibDayPlanRepo.full(runs[2]!.id, TODAY)).toEqual([])
  })

  it("leaves another ticker's run and a closed run alone", async () => {
    const x = jumpFixture()
    const run = await x.w.run('mr', 30, 'SOXL')
    const closed = await x.w.run('mr')
    await x.w.repos.runRepo.updateStatus(closed.id, 'closed')
    x.w.recorded()
    await makeSplitPauseStart(x.deps)(SPLIT, ctxOf(false))
    expect(await x.status(run)).toBe('active')
    expect(await x.status(closed)).toBe('closed')
    expect(await x.events(closed)).toEqual([])
  })
})

describe('makeWaitingAfterSplit', () => {
  it('an active MR run that answered a pending split is sent when the record comes', async () => {
    const x = waiting()
    const run = await x.w.run('mr', 30, 'tqqq')
    await rows(x.w, run.id)
    await cancelRows(x.w, run.id, 'split')
    await x.after()
    expect(x.sent).toEqual([run.id])
  })

  it('an active MR run with no row of today is sent', async () => {
    const x = waiting()
    const run = await x.w.run('mr')
    await x.after()
    expect(x.sent).toEqual([run.id])
  })

  it.each(['open', 'another cancel'])("an active MR run with today's orders out is not: %s", async (why) => {
    const x = waiting()
    const run = await x.w.run('mr')
    await rows(x.w, run.id)
    if (why === 'another cancel') await cancelRows(x.w, run.id, 'superseded')
    await x.after()
    expect(x.sent).toEqual([])
  })

  it.each([['other', 1], ['broker-filled', 0]] as const)('an MR run answered with figures today, with a row cancelled as %s, is sent %i time(s)', async (reason, times) => {
    const x = waiting()
    const run = await x.w.run('mr')
    await rows(x.w, run.id)
    await cancelRows(x.w, run.id, reason)
    x.w.answer(run.id)
    x.w.event(run.id, { closedAt: Math.floor(Date.parse(`${TODAY}T15:00:00Z`) / 1000), closedBy: 'answered' })
    await x.after()
    expect(x.sent).toHaveLength(times)
  })

  it('a VR run with orders_wait is, one without the mark is not', async () => {
    const x = waiting()
    const marked = await x.w.run('vr')
    const unmarked = await x.w.run('vr', 30, 'tqqq')
    x.w.event(marked.id, { ordersWait: true, closedAt: 2, closedBy: 'answered' })
    x.w.event(unmarked.id, { closedAt: 2, closedBy: 'answered' })
    await x.after()
    expect(x.sent).toEqual([marked.id])
  })

  it('a paused run, an IB run and a run of another ticker are not', async () => {
    const x = waiting()
    const runs = [await x.w.run('mr'), await x.w.run('vr'), await x.w.run('ib'), await x.w.run('mr', 30, 'SOXL')]
    await x.w.repos.runRepo.updateStatus(runs[0]!.id, 'paused')
    await x.w.repos.vrRunRepo.updateStatus(runs[1]!.id, 'paused')
    x.w.event(runs[1]!.id, { ordersWait: true })
    await x.after()
    expect(x.sent).toEqual([])
  })

  it('a run that fails does not stop the next', async () => {
    const x = waiting()
    const bad = await x.w.run('mr')
    const good = await x.w.run('mr', 30, 'tqqq')
    const list = x.w.repos.orderRepo.listForRun.bind(x.w.repos.orderRepo)
    x.w.repos.orderRepo.listForRun = async (runId, date) => {
      if (runId === bad.id) throw new Error('db down')
      return list(runId, date)
    }
    await x.after()
    expect(x.sent).toEqual([good.id])
  })
})

describe('makeWaitingAfterSplit on an amended record', () => {
  const amended = { amendedFrom: { numerator: 2, denominator: 1 } }

  it.each([[1, 'a first record', {}], [0, 'an amendment', amended]] as const)(
    'sends an MR run answered with figures, whose rows he cancelled by hand, %i time(s) on %s', async (times, _name, more) => {
      const x = jumpFixture()
      const sent: number[] = []
      const step = makeWaitingAfterSplit(x.deps, async (_deps, runId) => { sent.push(runId); return { kind: 'sent', same: false } })
      const run = await x.w.run('mr')
      await rows(x.w, run.id)
      await cancelRows(x.w, run.id, 'other')
      x.w.answer(run.id)
      x.w.event(run.id, { closedAt: Math.floor(Date.parse(`${TODAY}T15:00:00Z`) / 1000), closedBy: 'answered' })
      await step(SPLIT, ctxOf(false, more))
      expect(sent).toHaveLength(times)
    })
})
