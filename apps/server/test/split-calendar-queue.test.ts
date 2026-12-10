import { describe, expect, spyOn, test } from 'bun:test'
import { inQueue, readCalendar } from '../src/pipeline/split-calendar'
import { listed } from './split-calendar-fixture'
import { setupRefusal } from './split-calendar-refusal-fixture'

describe('the read queue', () => {
  test('two reads started together apply one after the other: one miss each, never two applies interleaved', async () => {
    const t = await setupRefusal()
    t.cal.seed([{ ticker: 'AAA', effectiveOn: '2026-12-20' as never }])
    t.script.answer = [listed('BBB', '2026-12-22')]
    let open = 0
    let overlapped = false
    const apply = t.cal.splitCalendarRepo.applyAnswer
    t.cal.splitCalendarRepo.applyAnswer = async (...args) => {
      open++
      overlapped ||= open > 1
      await new Promise((resolve) => setTimeout(resolve, 5))
      await apply(...args)
      open--
    }
    const outs = await Promise.all([t.run(), t.run()])
    expect(outs).toEqual([{ rows: 1, announced: 0 }, { rows: 1, announced: 0 }])
    expect(overlapped).toBe(false)
    expect(t.cal.rows.find((r) => r.ticker === 'AAA')!.missed).toBe(2)
  })

  test('a call behind one hung for 31 minutes runs, with one log line', async () => {
    const hung = new Promise<void>(() => {})
    const real = Date.now()
    const now = spyOn(Date, 'now')
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      now.mockReturnValue(real)
      void inQueue(() => hung)
      await Promise.resolve()
      now.mockReturnValue(real + 31 * 60 * 1000)
      const ran: string[] = []
      expect(await inQueue(async () => { ran.push('second'); return 7 })).toBe(7)
      expect(ran).toEqual(['second'])
      expect(error.mock.calls.map((c) => String(c[0]))).toEqual([`[split-calendar] a read from ${new Date(real).toISOString()} never finished; not waiting for it`])
    } finally {
      now.mockRestore()
      error.mockRestore()
    }
  })

  test('a call queued behind a call that has not started takes over when the one before that hung: the queue never stops for good', async () => {
    const realSet = globalThis.setTimeout
    const stuck: (() => void)[] = [] // the 30-minute waits: the test fires them, it never waits them out
    const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (typeof ms === 'number' && ms > 60_000) {
        stuck.push(fn)
        return 0
      }
      return realSet(fn, ms, ...rest)
    }) as never)
    const error = spyOn(console, 'error').mockImplementation(() => {})
    const tick = () => new Promise<void>((resolve) => realSet(resolve, 5))
    try {
      const order: string[] = []
      let releaseA: () => void = () => {}
      let releaseC: () => void = () => {}
      const a = inQueue(async () => { await new Promise<void>((resolve) => { releaseA = resolve }); order.push('A') })
      const startedB = Date.now()
      void inQueue(() => new Promise<void>(() => {})) // B starts when A is done, and hangs
      const c = inQueue(async () => { order.push('C'); await new Promise<void>((resolve) => { releaseC = resolve }) }) // queued while B has not started
      await tick()
      releaseA()
      await a
      await tick()
      expect(stuck).toHaveLength(2) // B's wait for A, and C's wait for B: each call times its predecessor itself
      stuck[1]!()
      await tick()
      expect(order).toEqual(['A', 'C'])
      const lines = error.mock.calls.map((x) => String(x[0]))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toMatch(/^\[split-calendar\] a read from \S+ never finished; not waiting for it$/)
      expect(Date.parse(lines[0]!.split(' ')[4]!)).toBeGreaterThanOrEqual(startedB)

      const d = inQueue(async () => { order.push('D') }) // behind C, which runs: D waits for it
      await tick()
      expect(order).toEqual(['A', 'C'])
      releaseC()
      await c
      await d
      expect(order).toEqual(['A', 'C', 'D'])
      expect(error).toHaveBeenCalledTimes(1)
    } finally {
      timers.mockRestore()
      error.mockRestore()
    }
  })

  test('a queued call goes on behind a quick one without a log line, and a failing job frees its successor', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const order: number[] = []
      const first = inQueue(async () => { await new Promise((r) => setTimeout(r, 5)); order.push(1); throw new Error('broke') })
      const second = inQueue(async () => { order.push(2); return 'ok' })
      await expect(first).rejects.toThrow('broke')
      expect(await second).toBe('ok')
      expect(order).toEqual([1, 2])
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })

  test('readCalendar answers off without the dependency', async () => {
    const t = await setupRefusal()
    t.deps.splitCalendar = undefined
    expect(await readCalendar(t.deps, false)).toEqual({ result: 'off', lacked: 0 })
  })
})
