import { describe, expect, test } from 'bun:test'
import { runMorningPipeline, type MorningSteps } from '../src/pipeline/day'
import { NEW, TODAY, mrSplit, nyAt, type MrSplit } from './mr-split-fixture'
import { quietConsole } from './split-events-fixture'

quietConsole()

/** Steps that only record their calls; `plan` is the job's first order insert. */
function recording(m: MrSplit) {
  const calls: string[] = []
  const steps: MorningSteps = {
    lookForJumps: async () => { calls.push('look') },
    openSplitEvents: async () => { calls.push('events') },
    sendPauseLines: async () => { calls.push('lines') },
  }
  const insert = m.w.repos.orderRepo.insertMany
  m.w.repos.orderRepo.insertMany = async (rows) => { calls.push('plan'); await insert(rows) }
  return { calls, steps }
}

describe('the split steps of the 07:30 job', () => {
  test('the job looks for jumps, opens events, then plans, and asks for the lines at its end', async () => {
    const m = await mrSplit({ rows: 'none', time: '07:30' })
    const { calls, steps } = recording(m)
    expect(await runMorningPipeline(m.deps, steps)).toBe('sent')
    expect(calls).toEqual(['look', 'events', 'plan', 'lines'])
  })

  test('an outside calendar that says closed: no look, and the lines are still asked for', async () => {
    const m = await mrSplit({ rows: 'none', time: '07:30' })
    m.deps.crossCheck = async () => ({ agree: false })
    const { calls, steps } = recording(m)
    expect(await runMorningPipeline(m.deps, steps)).toBe('conflict')
    expect(calls).toEqual(['lines'])
  })

  test('a market holiday: the same', async () => {
    const m = await mrSplit({ rows: 'none' })
    m.clock.at = nyAt('07:30', '2027-02-15')
    const { calls, steps } = recording(m)
    expect(await runMorningPipeline(m.deps, steps)).toBe('closed')
    expect(calls).toEqual(['lines'])
  })

  test('a data error: the same', async () => {
    const m = await mrSplit({ rows: 'none', time: '07:30' })
    m.deps.fetchLastClose = async () => { throw new Error('no data') }
    const { calls, steps } = recording(m)
    expect(await runMorningPipeline(m.deps, steps)).toBe('data-error')
    expect(calls).toEqual(['look', 'events', 'lines'])
  })

  test('a run paused by the split gets no old held line', async () => {
    const m = await mrSplit({ rows: 'none', time: '07:30' })
    m.w.recorded()
    m.market.close = NEW
    await runMorningPipeline(m.deps)
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(m.sent.filter((s) => s.includes('is held'))).toEqual([])
    expect(m.orders()).toEqual([])
  })

  test('deleted fills: the job plans nothing for the run and says why', async () => {
    const m = await mrSplit({ rows: 'none', time: '06:00' })
    m.w.recorded()
    await m.fill('sell', 10, 660_000n, TODAY)
    await m.pass()
    await m.w.repos.fillRepo.deleteById(m.id, m.w.f.fills.at(-1)!.id)
    await m.answer({ kind: 'confirmed' })
    m.clock.at = nyAt('07:30')
    expect(await runMorningPipeline(m.deps)).toBe('sent')
    expect(m.orders()).toEqual([])
    const said = m.w.f.notifications.filter((n) => n.text.startsWith(`Run #${m.id} TQQQ\n`))
    expect(said).toMatchObject([{ runId: m.id }])
    expect(m.sent).toContain(said[0]!.text)
  })

  test('a run that is active with an open event is paused and not planned', async () => {
    const m = await mrSplit({ rows: 'none', time: '07:30' })
    m.w.recorded()
    m.w.event(m.id)
    await runMorningPipeline(m.deps)
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(m.orders()).toEqual([])
  })
})
