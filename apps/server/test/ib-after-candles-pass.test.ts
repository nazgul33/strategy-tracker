import { describe, expect, spyOn, test } from 'bun:test'
import { ibMorningIdle, runIbMorning } from '../src/pipeline/ib-day'
import { resendAfterCandles } from '../src/wire/ib-after-candles'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, silence } from './ib-day-fixture'

const REPLACES = 'These replace the orders sent earlier today.'
const settled = <T>(p: Promise<T>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 30))])
const ticks = async () => { for (let i = 0; i < 50; i++) await Promise.resolve() }

// A pass whose send of the run's morning message is held open: `release` lets it go out.
async function heldPass() {
  const s = await ibDaySetup()
  s.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`) // 10:00 New York
  const out: string[] = []
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  let reached = false
  s.deps.send = async (_chat, text) => {
    reached = true
    await gate
    out.push(text)
  }
  const pass = runIbMorning(s.deps, { kind: 'early' })
  for (let i = 0; i < 200 && !reached; i++) await Promise.resolve()
  if (!reached) throw new Error('the pass never reached its send')
  return { ...s, out, release, pass }
}

describe('the step after a candle run and a running 04:30 pass', () => {
  test('the step sends nothing until the pass\'s message is out; the replacement follows it, and the rows are morning then resend', async () => {
    const restore = silence()
    try {
      const t = await heldPass()
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning']) // logged under the lock, the message still in flight
      await ibFill(t.f, t.runId, 'buy', 9, 100_000n, IB_PREV) // what the gained day changed: the plan differs from the logged row
      const log = spyOn(console, 'log')
      const step = resendAfterCandles(t.deps, { TQQQ: [IB_PREV] })
      await ticks()
      expect(await settled(step)).toBe(false)
      expect(log.mock.calls.filter((c) => String(c[0]).startsWith('[ib-after-candles] a pass of the 04:30 job is running'))).toHaveLength(1)
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning'])
      expect(t.out).toEqual([])

      t.release()
      await t.pass
      expect(await step).toBe(1)
      expect(t.out).toHaveLength(2)
      expect(t.out[0]).not.toContain(REPLACES)
      expect(t.out[1]).toContain(REPLACES)
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning', 'resend'])
    } finally {
      restore()
    }
  })

  test('a pass that throws still lets the step go on', async () => {
    const restore = silence()
    try {
      const t = await ibDaySetup()
      t.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`)
      const today = t.deps.today
      t.deps.today = () => { throw new Error('the clock broke') }
      await expect(runIbMorning(t.deps, { kind: 'early' })).rejects.toThrow('the clock broke')
      t.deps.today = today
      await ibMorningIdle()
      await resendAfterCandles(t.deps, { TQQQ: [IB_PREV] })
    } finally {
      restore()
    }
  })

  test('a pass that is hung when the step is called holds it until it returns, whatever the outcome', async () => {
    const restore = silence()
    try {
      const t = await heldPass()
      const idle = ibMorningIdle()
      expect(await settled(idle)).toBe(false)
      t.release()
      await t.pass
      await idle
    } finally {
      restore()
    }
  })

  test('with no pass running the step does not wait', async () => {
    const t = await ibDaySetup()
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await ibMorningIdle()
      await resendAfterCandles(t.deps, { TQQQ: [IB_PREV] })
      expect(log.mock.calls.filter((c) => String(c[0]).startsWith('[ib-after-candles] a pass'))).toEqual([])
    } finally {
      log.mockRestore()
    }
  })
})
