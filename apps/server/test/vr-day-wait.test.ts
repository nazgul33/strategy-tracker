import { describe, test, expect, spyOn } from 'bun:test'
import { runMorningPipeline } from '../src/pipeline/day'
import { makeCaptureInflight } from '../src/wire/capture-inflight'
import { setup as splitSetup } from './split-hold-jobs-fixture'
import { buy, cycle1, openCycle, setup } from './vr-day-fixture'

// A fake sleep: it records each wait and lets a test end the read after a given number of them.
function sleeper(onSleep: (n: number) => void = () => {}) {
  const slept: number[] = []
  return { slept, sleep: async (ms: number) => { slept.push(ms); onSleep(slept.length) } }
}

async function dueRun(over: Parameters<typeof setup>[0]) {
  const s = await setup(over)
  await openCycle(s.f, cycle1(s.vrId))
  await buy(s.f, s.vrId, 100, 500_000n, '2026-11-20')
  return s
}

describe('VR morning job: the bounded wait for screenshot reads in flight', () => {
  test('a due run with a read in flight waits, then rolls when it ends', async () => {
    const captureInflight = makeCaptureInflight()
    const end = captureInflight.begin()
    const s = sleeper((n) => { if (n === 3) end() })
    const { f, deps } = await dueRun({ captureInflight, sleep: s.sleep })
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(s.slept).toEqual([1000, 1000, 1000])
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('a due run with nothing in flight does not sleep', async () => {
    const s = sleeper()
    const { f, deps } = await dueRun({ captureInflight: makeCaptureInflight(), sleep: s.sleep })
    await runMorningPipeline(deps)
    expect(s.slept).toEqual([])
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('no due run: no wait', async () => {
    const captureInflight = makeCaptureInflight()
    captureInflight.begin()
    const s = sleeper()
    const { deps } = await dueRun({ captureInflight, sleep: s.sleep, today: () => '2026-12-01', fetchLastClose: async () => ({ date: '2026-11-30', close: 520_000n }) })
    await runMorningPipeline(deps)
    expect(s.slept).toEqual([])
  })

  test('a run held by waiting fills is not due to roll: no wait', async () => {
    const captureInflight = makeCaptureInflight()
    captureInflight.begin()
    const s = sleeper()
    const { f, deps, vrId } = await dueRun({ captureInflight, sleep: s.sleep })
    await f.repos.vrPendingRepo.insertMany([{ runId: vrId, captureId: 1, side: 'buy', shares: 1, price: 500_000n, fee: null, filledOn: '2026-12-04', dateRead: true, dupPrice: null, orderPrice: null }])
    await runMorningPipeline(deps)
    expect(s.slept).toEqual([])
  })

  test('cycle 1 due (shares, no cycle yet) waits too', async () => {
    const captureInflight = makeCaptureInflight()
    const end = captureInflight.begin()
    const s = sleeper((n) => { if (n === 1) end() })
    const { f, deps, vrId } = await setup({ captureInflight, sleep: s.sleep })
    await buy(f, vrId, 100, 500_000n, '2026-12-04')
    await runMorningPipeline(deps)
    expect(s.slept).toEqual([1000])
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('a read still in flight after the cap: the run rolls and a warning is logged', async () => {
    const captureInflight = makeCaptureInflight()
    captureInflight.begin()
    const s = sleeper()
    const { f, deps } = await dueRun({ captureInflight, sleep: s.sleep })
    await f.repos.settingsRepo.set('visionTimeoutSec', '30')
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(deps)).toBe('sent')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]![0])).toContain('still in flight')
    } finally {
      warn.mockRestore()
    }
    expect(s.slept).toHaveLength(40)
    expect(s.slept.reduce((a, b) => a + b, 0)).toBe(40_000)
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('the cap is the default vision time limit plus 10 s when none is saved', async () => {
    const captureInflight = makeCaptureInflight()
    captureInflight.begin()
    const s = sleeper()
    const { deps } = await dueRun({ captureInflight, sleep: s.sleep })
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await runMorningPipeline(deps)
    } finally {
      warn.mockRestore()
    }
    expect(s.slept.reduce((a, b) => a + b, 0)).toBe(70_000)
  })

  test('a due run held by a split: no wait', async () => {
    const captureInflight = makeCaptureInflight()
    captureInflight.begin()
    const s = sleeper()
    const w = await splitSetup({ vr: true, calendar: true, over: { fetchLastClose: async () => ({ date: '2026-12-04', close: 500_000n }), captureInflight, sleep: s.sleep } })
    await buy(w.f, w.vrId, 100, 500_000n, '2026-11-24')
    await openCycle(w.f, cycle1(w.vrId))
    await runMorningPipeline(w.deps)
    expect(s.slept).toEqual([])
    expect(w.f.vr.cycles).toHaveLength(1)
    expect(w.sent.some((x) => x.includes('is held for the split'))).toBe(true)
  })
})
