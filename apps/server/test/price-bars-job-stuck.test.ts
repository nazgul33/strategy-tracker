import { describe, test, expect, spyOn } from 'bun:test'
import { priceBarsRunning, lastPriceBarsResult } from '../src/pipeline/price-bars'
import { NINE_03, setup } from './price-bars-job-fixture'

const MINUTES = 60 * 1000
// the run is awaiting its first request: the repositories are fakes, so a few turns of the event loop are enough
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await Promise.resolve() }
const later = (minutes: number) => new Date(NINE_03.getTime() + minutes * MINUTES)

describe('runPriceBars, a run that never finishes', () => {
  // AAA is silent: no run leaves a candle for it, so the run that completes names it once on the no-candles line (its answer was
  // stored with nothing to store); any other notice would come from the old run, which the day's mark and the settings read show
  async function stuckRun() {
    const t = await setup({ owner: ['AAA', 'BBB'] })
    t.script.silent.add('AAA')
    let release!: () => void
    t.script.gate = new Promise<void>((r) => { release = r })
    const first = t.run()
    await until(() => t.calls.length > 0)
    return { t, first, release }
  }

  test('the calls of the next 29 minutes answer busy, and one 31 minutes later takes the run over, completes, and leaves the flag cleared', async () => {
    const { t, first, release } = await stuckRun()
    expect(priceBarsRunning()).toBe(true)
    t.script.gate = null // the old run's request is the only one that hangs

    t.clock.now = later(1)
    expect(await t.run()).toBe('busy')
    t.clock.now = later(29)
    expect(await t.run()).toBe('busy')
    expect(t.calls).toEqual([['AAA', '30m', '60d']])

    t.clock.now = later(31)
    const spy = spyOn(console, 'error').mockImplementation(() => {})
    let taken: Awaited<ReturnType<typeof t.run>>
    try {
      taken = await t.run()
      const lines = spy.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('never finished'))
      expect(lines).toEqual([`price bars: a run from ${NINE_03.toISOString()} never finished; starting a new one`])
    } finally { spy.mockRestore() }
    expect(typeof taken).toBe('object')
    expect(taken).toMatchObject({ tickers: 2 })
    expect(priceBarsRunning()).toBe(false)
    expect(t.forTicker('BBB')).toEqual(['30m 60d', '1h 730d'])

    release()
    await first
    expect(priceBarsRunning()).toBe(false)
  })

  test('the old run, when it resumes, serves no further ticker, sends no notice, and does not replace the last result or the new run\'s flag', async () => {
    const { t, first, release } = await stuckRun()
    t.script.gate = null
    t.clock.now = later(31)
    const taken = await t.run()
    if (typeof taken === 'string') throw new Error(taken)
    const notice = ['No price candles could be fetched for AAA. Check the symbol on the Settings page; the app tries again every 30 minutes.']
    expect(t.sent).toEqual(notice)
    const callsBefore = t.calls.length

    // when the old request returns it has failed, which a run that went on would report as a ticker without candles
    t.script.answers.set('AAA', 'failed')
    // a third run starts while the old one is still hanging: the flag is its own
    let release3!: () => void
    t.script.gate = new Promise<void>((r) => { release3 = r })
    t.clock.now = later(62)
    const calls = t.calls.length
    const third = t.run()
    await until(() => t.calls.length > calls)
    expect(priceBarsRunning()).toBe(true)
    t.script.gate = null
    const settingsReads = spyOn(t.f.repos.settingsRepo, 'getAll')
    release()
    await first
    // the old run let go of nothing that is not its own, and did nothing more
    expect(priceBarsRunning()).toBe(true)
    expect(t.calls.filter((c) => c[0] === 'BBB')).toHaveLength(2)
    expect(settingsReads).not.toHaveBeenCalled()
    expect(t.sent).toEqual(notice)
    release3()
    await third
    expect(priceBarsRunning()).toBe(false)
    expect(callsBefore).toBeGreaterThan(0)
    expect(lastPriceBarsResult()?.at).toEqual(later(62))
  })

  test('a run that is merely long (29 minutes) is never taken over: a call during an ordinary run answers busy', async () => {
    const { t, first, release } = await stuckRun()
    t.clock.now = later(30)
    expect(await t.run()).toBe('busy')
    release()
    expect(typeof (await first)).toBe('object')
  })

  test('an old run that resumes on its last ticker sends no notice either', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.script.silent.add('AAA')
    let release!: () => void
    t.script.gate = new Promise<void>((r) => { release = r })
    const first = t.run()
    await until(() => t.calls.length > 0)
    t.script.gate = null
    t.clock.now = later(31)
    await t.run()
    expect(t.sent).toHaveLength(1) // the run that took over names AAA, which stored nothing
    const settingsReads = spyOn(t.f.repos.settingsRepo, 'getAll')
    t.script.answers.set('AAA', 'failed') // what a run that went on would report: a ticker without candles
    release()
    await first
    expect(settingsReads).not.toHaveBeenCalled()
    expect(t.sent).toHaveLength(1)
    expect(priceBarsRunning()).toBe(false)
  })
})
