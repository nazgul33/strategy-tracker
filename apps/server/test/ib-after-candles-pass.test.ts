import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { noticeAfterCandles } from '../src/wire/ib-after-candles'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, silence } from './ib-day-fixture'
import { deferred } from './deferred'

const CHANGED = 'no longer match the books'
const settled = <T>(p: Promise<T>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 30))])

// A pass whose send of the run's morning message is held open: `release` lets it go out.
async function heldPass() {
  const s = await ibDaySetup()
  s.deps.now = () => new Date(`${IB_TODAY}T15:00:00Z`) // 10:00 New York
  const out: string[] = []
  const { promise: gate, release } = deferred()
  let calls = 0
  s.deps.send = async (_chat, text) => {
    if (calls++ === 0) await gate
    out.push(text)
  }
  const pass = runIbMorning(s.deps, { kind: 'early' })
  for (let i = 0; i < 200 && calls === 0; i++) await Promise.resolve()
  if (calls === 0) throw new Error('the pass never reached its send')
  return { ...s, out, release, pass }
}

describe('the step after a candle run and a running 04:30 pass', () => {
  test('while a pass holds its morning message the step\'s notice waits behind it, and the pass does not tell it again', async () => {
    const restore = silence()
    try {
      const t = await heldPass()
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning']) // logged under the lock, the message still in flight
      await ibFill(t.f, t.runId, 'buy', 9, 100_000n, IB_PREV) // what the gained day changed: the books differ from the fixed parts
      const step = noticeAfterCandles(t.deps, { TQQQ: [IB_PREV] })
      expect(await settled(step)).toBe(false)
      expect(t.out).toEqual([])
      t.release()
      await t.pass
      expect(await step).toBe(1)
      expect(t.out).toHaveLength(2)
      expect(t.out[0]).toContain('Infinite Buying orders for')
      expect(t.out[1]).toContain(CHANGED)
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning', 'changed'])
    } finally {
      restore()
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
      expect(await noticeAfterCandles(t.deps, { TQQQ: [IB_PREV] })).toBe(1)
      expect(t.f.ib.logs.map((r) => r.kind)).toEqual(['morning', 'changed'])
      expect(t.sent).toHaveLength(1)
      expect(t.sent[0]).toContain(CHANGED)
    } finally {
      restore()
    }
  })
})
