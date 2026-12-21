import { describe, test, expect } from 'bun:test'
import type { Cron } from 'croner'
import { startJobs } from '../src/pipeline/wire'
import { makePriceBarFakes } from './price-bar-fakes'
import { listed, setup as setupCalendar } from './split-calendar-fixture'
import { quietly } from './split-recorder-fixture'
import { setup } from './vr-day-fixture'
import { deferred, tick } from './deferred'

const EVENING = '0 17-19 * * 1-5'
const IB_FIRST = '30 4 * * 1-5'
const IB_RETRIES = '0 5,6 * * 1-5'
const IB_SLOTS = '0,30 7-14 * * 1-5'
const IB_FINAL = '0 15 * * 1-5'
const pat = (j: Cron): string => j.getPattern() ?? ''
const PRICE_BARS = ['33 4 * * 1-5', '3,33 5-19 * * 1-5', '3,33 20 * * 1-5', '3 21 * * 1-5']
const SPLIT_CALENDAR = '15 4,12,20 * * *'
const BAR_REMOVAL = '45 9 * * *'
const SPLIT_SWEEP = '45 10 * * *'
const BROKER_CLOSE = '20 16 * * 1-5'
const BROKER_EVENING = '10 20 * * 1-5'

describe('startJobs', () => {
  test('registers the morning, reminder, December, evening, the four IB jobs, the four candle jobs, the split calendar job, the candle removal check, the split sweep and the two broker sweeps', async () => {
    const { deps } = await setup({ today: () => '2026-11-26' }, { vr: null })
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m))
    try {
      const patterns = jobs.map((j) => j.getPattern())
      for (const p of ['30 7 * * 1-5', '5 16 * * 1-5', '0 8 1 12 *', EVENING, IB_FIRST, IB_RETRIES, IB_SLOTS, IB_FINAL, ...PRICE_BARS, SPLIT_CALENDAR, BAR_REMOVAL, SPLIT_SWEEP, BROKER_CLOSE, BROKER_EVENING]) expect(patterns).toContain(p)
      expect(jobs).toHaveLength(17)
      for (const j of jobs) expect(j.options.timezone).toBe('America/New_York')

      const ib = (p: string) => jobs.find((j) => j.getPattern() === p)!
      expect(ib(IB_FIRST).nextRun(new Date('2026-12-08T09:29:00Z'))?.toISOString()).toBe('2026-12-08T09:30:00.000Z')
      expect(ib(IB_RETRIES).nextRun(new Date('2026-12-08T09:30:00Z'))?.toISOString()).toBe('2026-12-08T10:00:00.000Z')
      expect(ib(IB_RETRIES).nextRun(new Date('2026-12-08T10:00:00Z'))?.toISOString()).toBe('2026-12-08T11:00:00.000Z')
      expect(ib(IB_SLOTS).nextRun(new Date('2026-12-08T12:00:00Z'))?.toISOString()).toBe('2026-12-08T12:30:00.000Z')
      expect(ib(IB_FINAL).nextRun(new Date('2026-12-08T12:00:00Z'))?.toISOString()).toBe('2026-12-08T20:00:00.000Z')
      expect(ib(IB_FIRST).nextRun(new Date('2026-12-04T12:00:00Z'))?.toISOString()).toBe('2026-12-07T09:30:00.000Z')
      for (const p of [IB_FIRST, IB_RETRIES, IB_SLOTS, IB_FINAL]) {
        await ib(p).trigger()
        expect(logs.filter((l) => l === 'ib morning: closed')).toHaveLength(1)
        logs.length = 0
      }

      const evening = jobs.find((j) => j.getPattern() === EVENING)!
      const next = (at: string) => evening.nextRun(new Date(at))?.toISOString()
      expect(next('2026-11-24T21:00:00Z')).toBe('2026-11-24T22:00:00.000Z')
      expect(next('2026-11-24T22:00:00Z')).toBe('2026-11-24T23:00:00.000Z')
      expect(next('2026-11-24T23:00:00Z')).toBe('2026-11-25T00:00:00.000Z')
      expect(next('2026-11-25T00:00:00Z')).toBe('2026-11-25T22:00:00.000Z')
      expect(next('2026-03-06T23:00:00Z')).toBe('2026-03-07T00:00:00.000Z')
      expect(next('2026-03-07T00:00:00Z')).toBe('2026-03-09T21:00:00.000Z')

      await evening.trigger()
      expect(logs).toContain('evening closes: closed')
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('the broker sweep jobs fire at 16:20 and 20:10 New York on a weekday and log one line: off, closed or the summary', async () => {
    const { deps } = await setup({ today: () => '2026-12-25' }, { vr: null })
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m))
    try {
      const ny = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
      const close = jobs.find((j) => pat(j) === BROKER_CLOSE)!
      const evening = jobs.find((j) => pat(j) === BROKER_EVENING)!
      expect(close.nextRuns(2, new Date('2026-12-04T12:00:00Z')).map(ny)).toEqual(['2026-12-04, 16:20', '2026-12-07, 16:20'])
      expect(evening.nextRuns(2, new Date('2026-12-04T12:00:00Z')).map(ny)).toEqual(['2026-12-04, 20:10', '2026-12-07, 20:10'])
      await close.trigger()
      expect(logs).toEqual(['broker sweep close: off'])
      const reasons: string[] = []
      deps.broker = { sweep: async (r) => { reasons.push(r); return 'swept' } }
      logs.length = 0
      await close.trigger()
      expect(logs).toEqual(['broker sweep close: closed'])
      deps.today = () => '2026-12-21'
      logs.length = 0
      await close.trigger()
      await evening.trigger()
      expect(logs).toEqual(['broker sweep close: swept', 'broker sweep evening: swept'])
      expect(reasons).toEqual(['close', 'evening'])
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('the candle jobs fire 34 times on a weekday, 04:33 to 21:03 New York, and never in a minute another job uses', async () => {
    const { deps } = await setup({ today: () => '2026-12-01' }, { vr: null })
    const jobs = startJobs(deps, () => {})
    try {
      // Tuesday 2026-12-01 is the day of the December nudge too, so every job of startJobs fires on it
      const from = new Date('2026-12-01T05:00:00Z')
      const to = new Date('2026-12-02T05:00:00Z')
      const minutes = (patterns: readonly string[]) => jobs.filter((j) => patterns.includes(pat(j)))
        .flatMap((j) => j.nextRuns(200, from)).filter((d) => d < to)
        .map((d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d))
      const bars = minutes(PRICE_BARS).sort()
      expect(bars).toHaveLength(34)
      expect(bars[0]).toBe('04:33')
      expect(bars.at(-1)).toBe('21:03')
      expect(bars.slice(0, 4)).toEqual(['04:33', '05:03', '05:33', '06:03'])
      expect(bars.slice(-4)).toEqual(['19:33', '20:03', '20:33', '21:03'])
      expect(new Set(bars).size).toBe(34)

      const others = new Set(minutes(jobs.map(pat).filter((p) => !PRICE_BARS.includes(p))))
      expect(others.size).toBeGreaterThan(8)
      expect(bars.filter((m) => others.has(m))).toEqual([])
      for (const p of PRICE_BARS) expect(jobs.find((j) => pat(j) === p)!.options.timezone).toBe('America/New_York')

      // Saturday: none
      const sat = jobs.filter((j) => PRICE_BARS.includes(pat(j))).flatMap((j) => j.nextRuns(1, new Date('2026-12-05T05:00:00Z')))
      expect(sat.every((d) => d.toISOString() >= '2026-12-07T09:33:00.000Z')).toBe(true)
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('a candle job logs one line: closed, the counters or off', async () => {
    const { deps } = await setup({ today: () => '2026-12-25', now: () => new Date('2026-12-25T15:03:00Z') }, { vr: null })
    deps.priceBars = { repo: makePriceBarFakes().priceBarRepo, settings: { getAll: async () => ({}), set: async () => {} }, ownerTickers: async () => [], collect: async () => 'stored' }
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m))
    try {
      const job = jobs.find((j) => j.getPattern() === PRICE_BARS[1])!
      await job.trigger()
      expect(logs).toEqual(['price bars: closed'])
      deps.now = () => new Date('2026-12-16T14:03:00Z')
      deps.today = () => '2026-12-16'
      logs.length = 0
      await job.trigger()
      expect(logs).toEqual(['price bars: 0 tickers, 0 stored, 0 held, 0 failed, 0 backfilled'])
      deps.priceBars = undefined
      logs.length = 0
      await job.trigger()
      expect(logs).toEqual(['price bars: off'])
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('the split calendar job fires at 04:15, 12:15 and 20:15 New York every day, Saturday included, in a minute no other job uses', async () => {
    const { deps } = await setup({ today: () => '2026-12-01' }, { vr: null })
    const jobs = startJobs(deps, () => {})
    try {
      const job = jobs.find((j) => pat(j) === SPLIT_CALENDAR)!
      expect(job.options.timezone).toBe('America/New_York')
      const ny = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
      // Saturday 2026-12-05 and Sunday 2026-12-06, from New York's midnight
      expect(job.nextRuns(6, new Date('2026-12-05T05:00:00Z')).map(ny)).toEqual([
        '2026-12-05, 04:15', '2026-12-05, 12:15', '2026-12-05, 20:15', '2026-12-06, 04:15', '2026-12-06, 12:15', '2026-12-06, 20:15',
      ])
      // New York time through the change to summer time
      expect(job.nextRuns(1, new Date('2027-03-14T06:00:00Z')).map((d) => d.toISOString())).toEqual(['2027-03-14T08:15:00.000Z'])

      const from = new Date('2026-12-01T05:00:00Z')
      const to = new Date('2026-12-02T05:00:00Z')
      const minute = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
      const mine = new Set(job.nextRuns(10, from).filter((d) => d < to).map(minute))
      expect([...mine].sort()).toEqual(['04:15', '12:15', '20:15'])
      const others = jobs.filter((j) => j !== job).flatMap((j) => j.nextRuns(200, from)).filter((d) => d < to).map(minute)
      expect(others.filter((m) => mine.has(m))).toEqual([])
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('the split calendar job logs one line: off, failed or what it read', async () => {
    const t = await setupCalendar({ owner: ['AAA'] })
    const logs: string[] = []
    const jobs = startJobs(t.deps, (m) => logs.push(m))
    try {
      const job = jobs.find((j) => pat(j) === SPLIT_CALENDAR)!
      t.script.answer = [listed('AAA', '2026-12-20')]
      await job.trigger()
      expect(logs).toEqual(['split calendar: 1 rows, 1 told'])
      logs.length = 0
      t.script.fail = true
      await quietly(() => job.trigger())
      expect(logs).toEqual(['split calendar: failed'])
      logs.length = 0
      t.deps.splitCalendar = undefined
      await job.trigger()
      expect(logs).toEqual(['split calendar: off'])
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('the candle removal check fires at 09:45 New York every day, Saturday included, in a minute no other job uses', async () => {
    const { deps } = await setup({ today: () => '2026-12-01' }, { vr: null })
    const jobs = startJobs(deps, () => {})
    try {
      const job = jobs.find((j) => pat(j) === BAR_REMOVAL)!
      expect(job.options.timezone).toBe('America/New_York')
      const ny = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
      expect(job.nextRuns(2, new Date('2026-12-05T05:00:00Z')).map(ny)).toEqual(['2026-12-05, 09:45', '2026-12-06, 09:45'])
      expect(job.nextRuns(1, new Date('2027-03-14T06:00:00Z')).map((d) => d.toISOString())).toEqual(['2027-03-14T13:45:00.000Z'])
      const from = new Date('2026-12-01T05:00:00Z')
      const to = new Date('2026-12-02T05:00:00Z')
      const minute = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
      const others = jobs.filter((j) => j !== job).flatMap((j) => j.nextRuns(200, from)).filter((d) => d < to).map(minute)
      expect(others.filter((m) => m === '09:45')).toEqual([])
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('the candle removal check logs one line: off, failed or what it did', async () => {
    const { deps } = await setup({ today: () => '2026-12-16', now: () => new Date('2026-12-16T15:00:00Z') }, { vr: null })
    const settings = { values: {} as Record<string, string> }
    deps.priceBars = { repo: makePriceBarFakes().priceBarRepo, settings: { getAll: async () => ({ ...settings.values }), set: async () => {} }, ownerTickers: async () => [], collect: async () => 'stored' }
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m))
    try {
      const job = jobs.find((j) => pat(j) === BAR_REMOVAL)!
      await job.trigger()
      expect(logs).toEqual(['bar removal: 0 in use, 0 told, 0 removed'])
      logs.length = 0
      settings.values.barTickers = '###'
      await quietly(() => job.trigger())
      expect(logs).toEqual(['bar removal: failed'])
      logs.length = 0
      deps.priceBars = undefined
      await job.trigger()
      expect(logs).toEqual(['bar removal: off'])
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('a candle job that is due while another run is going logs busy', async () => {
    const { deps } = await setup({ today: () => '2026-12-16', now: () => new Date('2026-12-16T14:03:00Z') }, { vr: null })
    const { promise: gate, release } = deferred()
    deps.priceBars = { repo: makePriceBarFakes().priceBarRepo, settings: { getAll: async () => ({}), set: async () => {} }, ownerTickers: async () => ['AAA'], collect: async () => { await gate; return 'stored' } }
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m))
    try {
      const job = jobs.find((j) => pat(j) === PRICE_BARS[1])!
      const first = job.trigger()
      await tick(10)
      await job.trigger()
      expect(logs).toEqual(['price bars: busy'])
      release()
      await first
      expect(logs).toEqual(['price bars: busy', 'price bars: 1 tickers, 1 stored, 0 held, 0 failed, 1 backfilled'])
    } finally {
      for (const j of jobs) j.stop()
    }
  })
})
