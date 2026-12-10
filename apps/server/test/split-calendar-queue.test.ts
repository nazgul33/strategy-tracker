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
