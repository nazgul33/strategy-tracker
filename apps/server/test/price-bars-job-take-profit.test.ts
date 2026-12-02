import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { lastPriceBarsResult, priceBarsRunning } from '../src/pipeline/price-bars'
import { A_START, A_TICKER, assumedRun } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { ORDERS } from './ib-take-profit-fixture'
import { WED, setup } from './price-bars-job-fixture'

const REACHED = 523_000n
const LINE = 'shares are assumed sold at $52.10'

// The job's clock is 09:03 on WED (2026-12-16); an IB run sent its orders at 04:30 and a candle of 08:30 reached the price.
async function withIbRun(o: Parameters<typeof setup>[0] = {}) {
  const t = await setup(o)
  const runId = await assumedRun(t.f)
  const k = candlesKit(t.f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, A_START)
  await k.sentAt(WED, '04:30', ORDERS)
  k.candle(WED, '08:30', 'pre', REACHED)
  return { ...k, ...t, runId } // `sent`: the texts sent to the chat, not the kit's writer of log rows
}

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

const logged = () => errors.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('[ib-take-profit]'))

describe('the take-profit line after a candle run', () => {
  test('a run that got as far as the tickers tells it, after the daily candle message, and the next run tells nothing', async () => {
    const t = await withIbRun()
    t.script.answers.set('TQQQ', 'terms-changed') // the daily message names the held ticker
    expect(await t.run()).not.toBe('closed')
    const lines = t.sent.map((s) => s)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('not being stored')
    expect(lines[1]).toContain(LINE)
    t.clock.now = new Date(t.clock.now.getTime() + 30 * 60 * 1000)
    await t.run()
    expect(t.sent).toHaveLength(2)
  })

  test('a step whose read of a run fails (the per-run catch inside the step) is logged once and changes neither the result nor the newest result', async () => {
    const a = await withIbRun()
    const clean = await a.run()
    expect(a.sent).toHaveLength(1)

    const b = await withIbRun()
    b.f.repos.ibDayNoticeRepo.has = async () => { throw new Error('database down') }
    const result = await b.run()
    expect(result).toEqual(clean)
    expect(lastPriceBarsResult()!.result as unknown).toEqual(result)
    expect(logged()).toHaveLength(1)
    expect(b.sent).toEqual([])
  })

  test('a step that throws out of the step (the wrapper in the job) is logged once and changes neither the result nor the newest result', async () => {
    const a = await withIbRun()
    let calls = 0
    a.priceBars.takeProfit = async () => { calls++; return 0 }
    const clean = await a.run()
    expect(calls).toBe(1)

    const b = await withIbRun()
    b.priceBars.takeProfit = async () => { throw new Error('the step broke') }
    const result = await b.run()
    expect(result).toEqual(clean)
    expect(lastPriceBarsResult()!.result as unknown).toEqual(result)
    expect(logged()).toEqual(['[ib-take-profit] step failed: Error: the step broke'])
    expect(priceBarsRunning()).toBe(false)
  })

  test('a run that was taken over while it sent its notices does not call the step; the run that took over did', async () => {
    const t = await withIbRun()
    let release!: () => void
    const hold = new Promise<void>((r) => { release = r })
    const getAll = t.f.repos.settingsRepo.getAll.bind(t.f.repos.settingsRepo)
    let hanging = false
    t.f.repos.settingsRepo.getAll = async () => {
      if (!hanging) { hanging = true; await hold }
      return getAll()
    }
    const first = t.run()
    for (let i = 0; i < 200 && !hanging; i++) await Promise.resolve() // the old run is in its daily notice
    expect(hanging).toBe(true)

    t.clock.now = new Date(t.clock.now.getTime() + 31 * 60 * 1000)
    const taken = await t.run()
    expect(typeof taken).toBe('object')
    expect(t.sent.filter((s) => s.includes(LINE))).toHaveLength(1)

    const reads = spyOn(t.f.repos.ibDayLogRepo, 'latestForDate')
    release()
    await first
    expect(reads).not.toHaveBeenCalled()
  })

  test('a closed day and a busy call do not call it', async () => {
    const c = await withIbRun({ now: new Date(nyAt('2026-12-25', '10:03') * 1000) })
    expect(await c.run()).toBe('closed')
    expect(c.sent).toEqual([])

    const t = await withIbRun()
    let open!: () => void
    t.script.gate = new Promise<void>((resolve) => { open = resolve })
    const first = t.run()
    expect(await t.run()).toBe('busy')
    expect(t.sent).toEqual([])
    open()
    await first
    expect(t.sent).toHaveLength(1)
    expect(t.sent[0]).toContain(LINE)
  })
})
