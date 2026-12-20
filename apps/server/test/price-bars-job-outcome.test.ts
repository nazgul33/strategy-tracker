import { describe, expect, spyOn, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { loginAs, makeDeps, makeFakes } from './http-fakes'
import { NINE_03, setup } from './price-bars-job-fixture'
import { deferred } from './deferred'

const MINUTES = 60 * 1000
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await Promise.resolve() }

type Setup = Awaited<ReturnType<typeof setup>>

// the status route over the job's own repository, on the job's day
async function statusOf(t: Setup) {
  const deps = { ...makeDeps(makeFakes()), repos: { ...t.f.repos, priceBarRepo: t.bars.priceBarRepo }, today: () => '2026-12-16' }
  const app = createApp(deps as never)
  const res = await app.request('/api/price-bars/status', { headers: await loginAs(app) })
  return ((await res.json()) as { tickers: { ticker: string; state: string; why: string | null }[] }).tickers.map((x) => [x.ticker, x.state, x.why])
}

describe('runPriceBars, the stored outcome', () => {
  test('one recordOutcome per ticker served, with its outcome; a throwing ticker records failed', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC'] })
    t.script.answers.set('BBB', 'gap')
    t.script.throws.add('CCC')
    const record = spyOn(t.bars.priceBarRepo.tickers, 'recordOutcome')
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run()
    } finally { err.mockRestore() }
    expect(record.mock.calls).toEqual([['AAA', 'stored'], ['BBB', 'gap'], ['CCC', 'failed']])
    expect((await t.bars.priceBarRepo.status()).map((r) => [r.ticker, r.lastOutcome, r.failStreak])).toEqual([['AAA', 'stored', 0], ['BBB', 'gap', 0], ['CCC', 'failed', 1]])
  })

  test('a throwing recordOutcome is logged and changes no count', async () => {
    const counts = async (breaks: boolean) => {
      const t = await setup({ owner: ['AAA', 'BBB'] })
      t.script.answers.set('BBB', 'failed')
      if (breaks) t.bars.priceBarRepo.tickers.recordOutcome = async () => { throw new Error('connection lost') }
      const err = spyOn(console, 'error').mockImplementation(() => {})
      try {
        const result = await t.run()
        return { result, lines: err.mock.calls.filter((c) => c[0] === '[price-bars] outcome not stored:').map((c) => [c[1], c[2]]) }
      } finally { err.mockRestore() }
    }
    const plain = await counts(false)
    const broken = await counts(true)
    expect(plain.lines).toEqual([])
    expect(broken.lines).toEqual([['AAA', 'Error: connection lost'], ['BBB', 'Error: connection lost']])
    expect(broken.result).toEqual(plain.result)
    expect(broken.result).toMatchObject({ tickers: 2, stored: 1, failed: 1 })
  })

  test('four failed runs in a row read failing on the status route, with why request-failed; a stored run resets it to ok', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.f.settings.barTickers = 'AAA'
    await t.seedTicker('AAA', 1, 0) // backfilled, with a candle of today: never behind
    t.script.answers.set('AAA', 'failed')
    for (let run = 1; run <= 4; run++) {
      t.clock.now = new Date(NINE_03.getTime() + run * 30 * MINUTES)
      await t.run()
      expect(await statusOf(t)).toEqual([['AAA', run < 4 ? 'ok' : 'failing', run < 4 ? null : 'request-failed']])
    }
    t.script.answers.set('AAA', 'stored')
    t.clock.now = new Date(NINE_03.getTime() + 5 * 30 * MINUTES)
    await t.run()
    expect(await statusOf(t)).toEqual([['AAA', 'ok', null]])
  })

  test('a run taken over while its ticker hangs records no outcome for that ticker when it resumes', async () => {
    const t = await setup({ owner: ['AAA'] })
    const { promise: gate, release } = deferred()
    t.script.gate = gate
    const first = t.run()
    await until(() => t.calls.length > 0)
    t.script.gate = null
    t.clock.now = new Date(NINE_03.getTime() + 31 * MINUTES)
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run() // takes the run over: stores AAA
    } finally { err.mockRestore() }
    expect((await t.bars.priceBarRepo.status())[0]).toMatchObject({ lastOutcome: 'stored', failStreak: 0 })

    t.script.answers.set('AAA', 'failed') // what the old request returns when it resumes
    const record = spyOn(t.bars.priceBarRepo.tickers, 'recordOutcome')
    release()
    await first
    expect(record).not.toHaveBeenCalled()
    expect((await t.bars.priceBarRepo.status())[0]).toMatchObject({ lastOutcome: 'stored', failStreak: 0 })
  })
})
