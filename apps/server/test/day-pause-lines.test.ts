import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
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

const alreadyPlanned = (m: MrSplit) => t('run-already-planned', 'en', { id: m.id, ticker: 'TQQQ' })
/** The messages that say why the job sent no list: the run's line, then the reason. */
const reasons = (m: MrSplit) => m.sent.filter((s) => s.startsWith(`Run #${m.id} TQQQ\n`))

describe('rows a split voided are no plan of the day', () => {
  test('answered while the split was pending: the job says why, and once it is recorded it sends the list', async () => {
    const m = await mrSplit()
    m.w.pending()
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    expect(await runMorningPipeline(m.deps)).toBe('sent')
    expect(m.sent).not.toContain(alreadyPlanned(m))
    expect(reasons(m)).toHaveLength(1)
    expect(m.orders()).toHaveLength(2)
    m.w.f.pendingSplits.length = 0
    m.w.recorded()
    m.market.close = NEW
    await runMorningPipeline(m.deps)
    expect(m.sent).not.toContain(alreadyPlanned(m))
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })

  test('no checked close: one message says why, and the run counts as failed', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    m.deps.fetchLastClose = async () => { throw new Error('no data') }
    expect(await runMorningPipeline(m.deps)).toBe('data-error')
    expect(reasons(m)).toHaveLength(1)
    expect(m.sent).not.toContain(t('warn-data-error', 'en', { id: m.id, ticker: 'TQQQ' }))
    expect(m.sent).not.toContain(alreadyPlanned(m))
  })

  test('a Resume with no checked close still warns of the data error', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    m.deps.fetchLastClose = async () => { throw new Error('no data') }
    expect(await m.send()).toEqual({ kind: 'none', why: 'no-close' })
    expect(m.sent).toContain(t('warn-data-error', 'en', { id: m.id, ticker: 'TQQQ' }))
  })

  test('deleted fills over voided rows: the job says why', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.fill('sell', 10, 660_000n, TODAY)
    await m.pass()
    await m.w.repos.fillRepo.deleteById(m.id, m.w.f.fills.at(-1)!.id)
    await m.answer({ kind: 'confirmed' })
    expect(await runMorningPipeline(m.deps)).toBe('sent')
    expect(reasons(m)).toHaveLength(1)
    expect(m.sent).not.toContain(alreadyPlanned(m))
    expect(m.orders()).toHaveLength(2)
  })

  test('rows voided while the close was fetched: the job hands the run over too', async () => {
    const m = await mrSplit({ rows: 'none' })
    const fetch = m.deps.fetchLastClose
    m.deps.fetchLastClose = async (ticker) => {
      if (m.orders().length === 0) {
        await m.w.repos.orderRepo.insertMany([{ runId: m.id, tradeDate: TODAY, kind: 'sell_loc', bucketIdx: 0, limitPrice: 660_000n, shares: 30, status: 'cancelled' }])
        m.orders()[0]!.cancelReason = 'split'
      }
      return fetch(ticker)
    }
    await runMorningPipeline(m.deps)
    expect(m.sent).not.toContain(alreadyPlanned(m))
    expect(m.openOf('sell_loc')).toEqual([[30, 660_000n]])
  })

  test('the split is open and the pause write fails: the warning names the split', async () => {
    const m = await mrSplit()
    for (const o of m.orders()) await m.w.repos.orderRepo.setStatus(o.id, 'cancelled', 'split')
    m.w.recorded()
    m.w.repos.splitEventRepo.open = async () => { throw new Error('db down') }
    await runMorningPipeline(m.deps)
    expect(m.sent).toContain(t('warn-run-split', 'en', { id: m.id, ticker: 'TQQQ', day: TODAY, num: 2, den: 1 }))
    expect(m.sent).not.toContain(alreadyPlanned(m))
    expect(m.orders()).toHaveLength(2)
  })
})

describe('a split step that fails', () => {
  test('pause lines that fail never replace what the morning answered', async () => {
    const m = await mrSplit({ rows: 'none', time: '07:30' })
    const { steps } = recording(m)
    steps.sendPauseLines = async () => { throw new Error('telegram down') }
    expect(await runMorningPipeline(m.deps, steps)).toBe('sent')
    expect(m.orders().length).toBeGreaterThan(0)
  })

  test('a jump look that fails stops the morning before anything is planned, and he is told', async () => {
    const m = await mrSplit({ rows: 'none', time: '07:30' })
    const { calls, steps } = recording(m)
    steps.lookForJumps = async () => { throw new Error('db down') }
    await expect(runMorningPipeline(m.deps, steps)).rejects.toThrow('db down')
    expect(m.sent).toContain(t('warn-pipeline-error', 'en'))
    expect(calls).toEqual(['lines'])
    expect(m.orders()).toEqual([])
  })
})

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
