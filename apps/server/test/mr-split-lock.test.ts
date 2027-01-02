import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { runMorningPipeline } from '../src/pipeline/day'
import { NEW, TODAY, mrSplit, type MrSplit } from './mr-split-fixture'
import { quietConsole } from './split-events-fixture'

quietConsole()

const SPLIT_OPEN = { kind: 'none', why: 'split-open' } as const

/**
 * The provider records the split while the plan asks it for the close: after every pass, before the read under the run lock. `ahead`: the
 * requests that come before the plan's.
 */
function recordInsideFetch(m: MrSplit, ahead = 0) {
  const fetch = m.deps.fetchLastClose
  let asked = 0
  m.deps.fetchLastClose = async (ticker) => {
    if (asked++ === ahead) m.w.recorded()
    return fetch(ticker)
  }
}

describe('a plan never crosses a split the run was not paused for', () => {
  test.each([
    ['a recorded split', (m: MrSplit) => { m.w.recorded() }, 'warn-run-split', '2 for 1'],
    ['a jump', (m: MrSplit) => { m.w.price(TODAY, NEW) }, 'warn-run-split-no-ratio', 'a stock split'],
  ] as const)('N4: the pause write fails, for %s: the 07:30 job and sendMrToday plan nothing', async (_name, split, key, named) => {
    const m = await mrSplit({ rows: 'none' })
    split(m)
    m.w.repos.splitEventRepo.open = async () => { throw new Error('db down') }
    await runMorningPipeline(m.deps)
    expect(m.run().status).toBe('active')
    expect(m.orders()).toEqual([])
    const values = { id: m.id, ticker: 'TQQQ', day: TODAY, num: 2, den: 1 }
    expect(m.sent).toContain(t(key, 'en', values))
    expect(t(key, 'en', values)).toContain(named)
    expect(t(key, 'en', values)).toContain(TODAY)
    m.sent.length = 0
    m.deps.digestLang = 'ko'
    await runMorningPipeline(m.deps)
    expect(m.sent).toContain(t(key, 'ko', values))
    expect(m.orders()).toEqual([])
    expect(await m.send()).toEqual(SPLIT_OPEN)
    expect(m.orders()).toEqual([])
  })

  test('a split recorded inside the close fetch of the job stops the plan under the lock, and the next job pauses the run', async () => {
    const m = await mrSplit({ rows: 'none' })
    recordInsideFetch(m, 1) // the jump look asks first
    await runMorningPipeline(m.deps)
    expect(m.orders()).toEqual([])
    expect(m.run().status).toBe('active')
    await runMorningPipeline(m.deps)
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(m.orders()).toEqual([])
  })

  test('a split recorded inside the close fetch of sendMrToday stops the plan under the lock, and the next pass pauses the run', async () => {
    const m = await mrSplit({ rows: 'none' })
    recordInsideFetch(m)
    expect(await m.send()).toEqual(SPLIT_OPEN)
    expect(m.orders()).toEqual([])
    await m.pass()
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
  })
})
