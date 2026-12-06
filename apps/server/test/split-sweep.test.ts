import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { startJobs } from '../src/pipeline/wire'
import { sweepSplits, SWEEP_DAYS, type SplitSweepDeps } from '../src/pipeline/split-sweep'
import type { RecordSplits, RecordSplitsOptions } from '../src/market/splits'
import { setup } from './vr-day-fixture'

const SUNDAY = '2026-12-06'
const NOON = new Date('2026-12-06T17:00:00Z')

afterEach(() => { for (const s of [console.log, console.error]) (s as { mockRestore?: () => void }).mockRestore?.() })

const split = (date: string): SplitEvent => ({ date, numerator: 2, denominator: 1 })

interface Call { ticker: string; reported: readonly SplitEvent[]; opts?: RecordSplitsOptions }

/** Live runs `MRA` and `VRB`, the owner's list `OWN`, a pending row for `PND`, a fetch and a recorder that note what they are asked. */
async function sweepSetup(o: { fetch?: SplitSweepDeps['fetchBars']; answer?: (ticker: string) => { recorded: number; pending: number } } = {}) {
  const t = await setup({ today: () => SUNDAY, now: () => NOON }, { mr: 'MRA', vr: 'VRB' })
  const asked: { ticker: string; from: string; to: string }[] = []
  const calls: Call[] = []
  const splits: Record<string, SplitEvent[]> = { MRA: [split('2026-11-02')] }
  const fetchBars: SplitSweepDeps['fetchBars'] = o.fetch ?? (async (ticker, from, to) => {
    asked.push({ ticker, from, to })
    return { bars: [] as OHLCBar[], splits: splits[ticker] ?? [] }
  })
  const recordSplits: RecordSplits = async (ticker, reported, opts) => {
    calls.push({ ticker, reported, opts })
    return o.answer?.(ticker) ?? { recorded: 0, pending: 0 }
  }
  t.deps.splitSweep = { fetchBars }
  t.deps.recordSplits = recordSplits
  t.deps.priceBars = {
    repo: t.f.repos.priceBarRepo, collect: async () => 'stored', ownerTickers: async () => ['own'],
    settings: { getAll: async () => ({}), set: async () => {} },
  }
  await t.f.repos.priceSplitPendingRepo.put([{ ticker: 'PND', effectiveOn: '2026-11-20', numerator: 3, denominator: 1, quiet: false }])
  await t.f.repos.priceSplitPendingRepo.put([{ ticker: 'own', effectiveOn: '2026-11-21', numerator: 3, denominator: 1, quiet: false }])
  return { ...t, asked, calls, splits }
}

const quiet = () => { spyOn(console, 'log').mockImplementation(() => {}); spyOn(console, 'error').mockImplementation(() => {}) }

describe('sweepSplits', () => {
  test('the tickers: the live, owner and sim lists then the pending tickers, each once', async () => {
    quiet()
    const t = await sweepSetup()
    await t.f.repos.priceBarRepo.tickers.useForSim('SIMX', SUNDAY)
    const res = await sweepSplits(t.deps)
    expect(t.asked.map((a) => a.ticker)).toEqual(['MRA', 'VRB', 'OWN', 'SIMX', 'PND'])
    expect(res).toEqual({ tickers: 5, recorded: 0, pending: 0, failed: 0 })
  })

  test('the window is today − 92 days through the last finished day; Sunday 2026-12-06 asks 2026-09-05 to 2026-12-04', async () => {
    quiet()
    expect(SWEEP_DAYS).toBe(92)
    const t = await sweepSetup()
    await sweepSplits(t.deps)
    expect(t.asked.length).toBeGreaterThan(0)
    for (const a of t.asked) expect(a).toMatchObject({ from: '2026-09-05', to: '2026-12-04' })
  })

  test('the answer’s splits go to the recorder with retryAll, not quiet', async () => {
    quiet()
    const t = await sweepSetup()
    await sweepSplits(t.deps)
    const mra = t.calls.find((c) => c.ticker === 'MRA')!
    expect(mra.reported).toEqual([split('2026-11-02')])
    expect(mra.opts).toEqual({ retryAll: true })
    expect(t.calls.find((c) => c.ticker === 'PND')!.reported).toEqual([])
  })

  test('one failing ticker does not stop the others', async () => {
    quiet()
    const asked: string[] = []
    const t = await sweepSetup({ fetch: async (ticker) => { asked.push(ticker); if (ticker === 'VRB') throw new Error('provider down'); return { bars: [], splits: [] } } })
    const res = await sweepSplits(t.deps)
    expect(asked).toEqual(['MRA', 'VRB', 'OWN', 'PND'])
    expect(res).toEqual({ tickers: 4, recorded: 0, pending: 0, failed: 1 })
    expect(console.error).toHaveBeenCalledWith('[splits] sweep: VRB failed:', 'Error: provider down')
    expect(t.calls.map((c) => c.ticker)).toEqual(['MRA', 'OWN', 'PND'])
  })

  test('a second start while one runs answers busy', async () => {
    quiet()
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const t = await sweepSetup({ fetch: async () => { await gate; return { bars: [], splits: [] } } })
    const first = sweepSplits(t.deps)
    expect(await sweepSplits(t.deps)).toBe('busy')
    release()
    expect(await first).toMatchObject({ tickers: 4, failed: 0 })
    expect(await sweepSplits(t.deps)).toMatchObject({ tickers: 4 })
  })

  test('the end line and the counts', async () => {
    quiet()
    const t = await sweepSetup({ answer: (ticker) => (ticker === 'MRA' ? { recorded: 2, pending: 0 } : ticker === 'PND' ? { recorded: 0, pending: 1 } : { recorded: 1, pending: 1 }) })
    const res = await sweepSplits(t.deps)
    expect(res).toEqual({ tickers: 4, recorded: 4, pending: 3, failed: 0 })
    expect(console.log).toHaveBeenCalledTimes(1)
    expect(console.log).toHaveBeenCalledWith('[splits] sweep: 4 tickers, 4 recorded, 3 pending, 0 failed')
  })

  test('a failing pending-tickers read is logged and the lists are still swept; a failing owner list counts as none', async () => {
    quiet()
    const t = await sweepSetup()
    t.f.repos.priceSplitPendingRepo.tickers = async () => { throw new Error('db') }
    t.deps.priceBars!.ownerTickers = async () => { throw new Error('settings') }
    const res = await sweepSplits(t.deps)
    expect(t.asked.map((a) => a.ticker)).toEqual(['MRA', 'VRB'])
    expect(res).toMatchObject({ tickers: 2, failed: 0 })
  })

  test('without deps.priceBars only the live and pending tickers are swept', async () => {
    quiet()
    const t = await sweepSetup()
    delete t.deps.priceBars
    await sweepSplits(t.deps)
    expect(t.asked.map((a) => a.ticker)).toEqual(['MRA', 'VRB', 'OWN', 'PND'])
  })

  test('off without splitSweep or recordSplits', async () => {
    const t = await sweepSetup()
    delete t.deps.splitSweep
    expect(await sweepSplits(t.deps)).toBe('off')
    t.deps.splitSweep = { fetchBars: async () => ({ bars: [], splits: [] }) }
    delete t.deps.recordSplits
    expect(await sweepSplits(t.deps)).toBe('off')
    expect(t.calls).toEqual([])
  })

  test('never throws: a clock that throws is logged and the line still ends the sweep', async () => {
    quiet()
    const t = await sweepSetup()
    t.deps.now = () => { throw new Error('clock') }
    expect(await sweepSplits(t.deps)).toEqual({ tickers: 0, recorded: 0, pending: 0, failed: 0 })
    expect(console.error).toHaveBeenCalledWith('[splits] sweep failed:', 'Error: clock')
  })
})

describe('the cron', () => {
  test('startJobs schedules 45 10 * * * in New York', async () => {
    quiet()
    const t = await sweepSetup()
    const logs: string[] = []
    const jobs = startJobs(t.deps, (m) => logs.push(m))
    try {
      const job = jobs.find((j) => j.getPattern() === '45 10 * * *')!
      expect(job.options.timezone).toBe('America/New_York')
      expect(job.nextRun(new Date('2026-12-06T15:44:00Z'))?.toISOString()).toBe('2026-12-06T15:45:00.000Z')
      expect(job.nextRun(new Date('2026-12-06T15:45:00Z'))?.toISOString()).toBe('2026-12-07T15:45:00.000Z')
      await job.trigger()
      expect(logs).toContain('split sweep: 4 tickers, 0 recorded, 0 pending, 0 failed')
    } finally {
      for (const j of jobs) j.stop()
    }
  })

  test('a sweep without its deps logs off', async () => {
    const { deps } = await setup({ today: () => SUNDAY }, { vr: null })
    const logs: string[] = []
    const jobs = startJobs(deps, (m) => logs.push(m))
    try {
      await jobs.find((j) => j.getPattern() === '45 10 * * *')!.trigger()
      expect(logs).toContain('split sweep: off')
    } finally {
      for (const j of jobs) j.stop()
    }
  })
})
