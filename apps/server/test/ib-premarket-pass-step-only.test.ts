import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, addIbRun, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'
import { lastState, premarketSetup } from './ib-premarket-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

describe('inside a pass only the step before the loop stores the day\'s price', () => {
  test('a price that appears after the step is not stored by the loop: both runs go out provisional and the next pass\'s step replaces both once', async () => {
    const s = await premarketSetup()
    const b = await addIbRun(s.f, 'TQQQ', 'T2')
    // The step of the 04:30 pass finds no price, and so does a loop that asks for the first run (the old loop did); the request for the second run of
    // that loop, and every request of the 05:00 pass, finds one: with the old loop the second run would go out final, so the run itself fails.
    let later = false
    Object.defineProperty(s.price, 'value', { get: () => (later || s.preCalls.length > 2 ? 101_000n : null), configurable: true })

    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 2 })
    expect(s.preCalls).toHaveLength(1)
    expect(s.f.ib.refs).toEqual([])
    expect(s.kinds(s.runId)).toEqual(['morning'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(lastState(s.f, s.runId).provisional).toBe(true)
    expect(lastState(s.f, b).provisional).toBe(true)
    expect(s.sent).toHaveLength(2)

    later = true
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
    expect(s.sent).toHaveLength(4)
    for (const text of s.sent.slice(2)) {
      const lines = text.split('\n')
      expect(lines[1]).toBe(t('ib-orders-replace', 'en'))
      expect(lines[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    }
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(b)).toEqual(['morning', 'resend'])

    expect(await s.pass('06:00')).toEqual(NONE)
    expect(await s.pass('07:00', true)).toBe('idle')
    expect(s.sent).toHaveLength(4)
    expect(await s.sentNow(s.runId)).toBe('same')
    expect(await s.sentNow(b)).toBe('same')
  })

  test('a run that waits for a split stores nothing itself: a price that appears after the step is left to the next pass\'s step', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: null })
      let calls = 0
      s.deps.fetchPreMarketPrice = async () => (++calls === 1 ? null : 505_000n)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...NONE, skipped: 1 })
      expect(calls).toBe(1)
      expect(s.f.ib.refs).toEqual([])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...NONE, waiting: 1 })
      expect(calls).toBe(2)
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
    } finally {
      restore()
    }
  })
})
