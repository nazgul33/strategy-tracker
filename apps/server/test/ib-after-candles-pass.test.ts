import { describe, expect, spyOn, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { resendAfterCandles } from '../src/wire/ib-after-candles'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, silence } from './ib-day-fixture'
import { deferred } from './deferred'

const REPLACES = 'These replace the orders sent earlier today.'
const settled = <T>(p: Promise<T>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 30))])
const ticks = async () => { for (let i = 0; i < 50; i++) await Promise.resolve() }

// A pass whose send of the run's morning message is held open: `release` lets it go out.
async function heldPass() {
  const s = await ibDaySetup()
  s.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`) // 10:00 New York
  const out: string[] = []
  const { promise: gate, release } = deferred()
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
  test('while a pass holds its morning message the step logs its replacement at once and sends it after the morning message', async () => {
    const restore = silence()
    try {
      const t = await heldPass()
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning']) // logged under the lock, the message still in flight
      await ibFill(t.f, t.runId, 'buy', 9, 100_000n, IB_PREV) // what the gained day changed: the plan differs from the logged row
      const step = resendAfterCandles(t.deps, { TQQQ: [IB_PREV] })
      await ticks()
      for (let i = 0; i < 200 && t.f.ib.logs.length < 2; i++) await Promise.resolve()
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning', 'resend'])
      expect(t.out).toEqual([])
      expect(await settled(step)).toBe(false)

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

  test('the step never logs a wait line', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const t = await heldPass()
      await ibFill(t.f, t.runId, 'buy', 9, 100_000n, IB_PREV)
      const step = resendAfterCandles(t.deps, { TQQQ: [IB_PREV] })
      await ticks()
      t.release()
      await t.pass
      await step
      expect(log.mock.calls.filter((c) => String(c[0]).startsWith('[ib-after-candles] a pass'))).toEqual([])
    } finally {
      log.mockRestore()
    }
  })

  test('a pass that throws does not hold the step', async () => {
    const restore = silence()
    try {
      const t = await ibDaySetup()
      t.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`)
      // The pass writes its morning row and takes its turn, then breaks before it can send: the roster of chats is read to build the send.
      // The send guards its own arguments: the row is written `none` and the turn goes.
      let broken = true
      Object.defineProperty(t.deps, 'allowedChatIds', { get: () => { if (broken && t.f.ib.logs.length > 0) throw new Error('the roster broke'); return ['c1'] } })
      await runIbMorning(t.deps, { kind: 'early' })
      broken = false
      expect(t.f.ib.logs.map((r) => [r.kind, r.delivery])).toEqual([['morning', 'none']])
      await ibFill(t.f, t.runId, 'buy', 9, 100_000n, IB_PREV)
      expect(await resendAfterCandles(t.deps, { TQQQ: [IB_PREV] })).toBe(1)
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning', 'resend'])
      expect(t.sent).toHaveLength(1)
      expect(t.sent[0]).not.toContain(REPLACES)
    } finally {
      restore()
    }
  })

  test('with no pass running the step sends at once', async () => {
    const restore = silence()
    try {
      const t = await ibDaySetup()
      t.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`)
      expect(await runIbMorning(t.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      await ibFill(t.f, t.runId, 'buy', 9, 100_000n, IB_PREV)
      expect(await resendAfterCandles(t.deps, { TQQQ: [IB_PREV] })).toBe(1)
      expect(t.sent).toHaveLength(2)
      expect(t.sent[1]).toContain(REPLACES)
    } finally {
      restore()
    }
  })
})
