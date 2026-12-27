import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import type { CollectOutcome } from '../src/market/price-bars'
import { referenceAfterCandles } from '../src/wire/ib-premarket'
import { NONE, STORED, JUMP, replaced, servedAndOpen, type TwoRuns } from './ib-two-runs-fixture'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

/** A later pass, then the candle run with the day's 04:00 candle: no message and no row more. */
async function nothingMore({ s, b }: TwoRuns, hhmm = '07:30') {
  const before = { sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }
  await s.pass(hhmm, true)
  s.candle(101_000n)
  s.at('08:03')
  expect(await referenceAfterCandles(s.deps, STORED as Record<string, CollectOutcome>)).toBe(0)
  expect({ sent: s.sent.length, a: s.kinds(), b: s.kinds(b) }).toEqual(before)
}

describe('two runs on one ticker: run A sent provisional orders at 04:30, run B still open when a later pass stores the price', () => {
  test('07:00: A gets its replacement once, B its orders once, and nothing more follows', async () => {
    const runs = await servedAndOpen()
    const { s, b } = runs
    s.price.value = 101_000n
    expect(await s.pass('07:00', true)).toEqual({ ...NONE, sent: 1 })
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(s.sent).toHaveLength(3)
    expect(replaced(s.sent[1]!)).toBe(true)
    expect(s.sent[1]).toContain('Tq  TQQQ')
    expect(replaced(s.sent[2]!)).toBe(false)
    expect(s.sent[2]).toContain('T2  TQQQ')
    expect(await s.sentNow()).toBe('same')
    await nothingMore(runs)
  })

  test('09:30: B gets its orders; A gets nothing by itself and reads differs', async () => {
    const runs = await servedAndOpen()
    const { s, b } = runs
    s.price.value = 101_000n
    expect(await s.pass('09:30', true)).toEqual({ ...NONE, sent: 1 })
    expect(s.kinds()).toEqual(['morning'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(s.sent).toHaveLength(2)
    expect(await s.sentNow()).toBe('differs')
    await nothingMore(runs, '10:00')
  })

  test('a jump price: A is paused with one message that says to cancel the sent orders and no replacement; B, with no shares, gets its orders', async () => {
    const runs = await servedAndOpen({ shares: 'a' })
    const { s, b } = runs
    s.price.value = JUMP
    expect(await s.pass('07:00', true)).toEqual({ ...NONE, sent: 1 })
    expect((await s.f.repos.ibRunRepo.get(s.runId))!).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.kinds()).toEqual(['morning', 'paused'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(s.sent).toHaveLength(3)
    expect(s.sent[1]).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(replaced(s.sent[1]!)).toBe(false)
    expect(s.sent[2]).toContain('T2  TQQQ')
    expect(s.sent[2]).toContain('Infinite Buying orders for')
    await nothingMore(runs)
  })

  test('a jump price with shares in both: each is paused with one message, only A is told to cancel, no orders go out', async () => {
    const runs = await servedAndOpen({ shares: 'both' })
    const { s, b } = runs
    s.price.value = JUMP
    expect(await s.pass('07:00', true)).toEqual(NONE)
    expect(s.kinds()).toEqual(['morning', 'paused'])
    expect(s.kinds(b)).toEqual(['paused'])
    expect(s.sent).toHaveLength(3)
    expect(s.sent[1]).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    expect(s.sent[2]).toContain(t('ib-split-head-premarket', 'en', { name: 'T2', ticker: 'TQQQ' }))
    expect(s.sent[2]).not.toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    await nothingMore(runs)
  })
})
