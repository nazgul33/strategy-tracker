import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { logIbPlan } from '../src/domain/ib/resend'
import { nyNowOf } from '../src/domain/ib/order-day'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, seedCloses, silence, priceOfToday } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'
import { lastState, premarketSetup } from './ib-premarket-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

describe('the IB passes replace provisional orders once the day\'s price is stored', () => {
  test('no price at 04:30: nothing stored, a morning row with provisional: true, the message with ib-provisional; the step alone asks once in each early pass and nothing more is sent', async () => {
    const s = await premarketSetup()
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 1 })
    expect(s.f.ib.refs).toEqual([])
    expect(s.kinds()).toEqual(['morning'])
    expect(lastState(s.f, s.runId).provisional).toBe(true)
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(t('ib-provisional', 'en'))
    expect(s.sent[0]).toContain('Reference price: $10.00 (the last close, provisional)')
    const asked = [s.preCalls.length]
    for (const hhmm of ['05:00', '06:00']) {
      await s.pass(hhmm)
      asked.push(s.preCalls.length)
    }
    expect(asked).toEqual([1, 2, 3])
    expect(await s.pass('07:00', true)).toBe('idle') // every run is served: no request
    expect(s.preCalls).toHaveLength(3)
    expect(s.sent).toHaveLength(1)
    expect(s.f.ib.refs).toEqual([])
  })

  test.each(['provider', 'candle'] as const)('a price at 05:00 (from the %s): the step stores it and sends one resend row; the 06:00 and 07:00 passes send nothing', async (source) => {
    const s = await premarketSetup()
    await s.pass('04:30')
    if (source === 'provider') s.price.value = 101_000n
    else s.candle(101_000n) // no pre-market price: the close of the stored 04:00 candle is taken
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(lastState(s.f, s.runId).provisional).toBe(false)
    expect(s.sent).toHaveLength(2)
    const lines = s.sent[1]!.split('\n')
    expect(lines[1]).toBe(t('ib-orders-replace', 'en'))
    expect(lines[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(s.sent[1]).toContain(t('ib-ref-premarket', 'en', { price: '$10.10' }))
    expect(s.sent[1]).toContain('$11.11')
    expect(await s.pass('06:00')).toEqual(NONE)
    expect(await s.pass('07:00', true)).toBe('idle')
    expect(s.sent).toHaveLength(2)
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(await s.sentNow()).toBe('same')
  })

  test('call B, the order: run A sent provisional at 04:30 and run B created at 04:45 on the same ticker; at 05:00 the step stores before the loop, replaces A once, the loop plans B final', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.at('04:45')
    const b = await addIbRun(s.f, 'TQQQ', 'T2')
    const before = s.preCalls.length
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual({ ...NONE, sent: 1 })
    expect(s.preCalls.length - before).toBe(1)
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(lastState(s.f, b).provisional).toBe(false)
    expect(s.sent).toHaveLength(3)
    expect(s.sent[1]!.split('\n')[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(s.sent[2]).not.toContain(t('ib-orders-replace', 'en'))
  })

  test('a provisional Resend at 04:31 is a resend row; the 05:00 pass replaces it once with the reason line; the morning message is not sent again', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.at('04:31')
    const read = await logIbPlan((await s.f.repos.ibRunRepo.get(s.runId))!, 'en', { repos: s.f.repos, now: nyNowOf(s.deps) })
    expect(read).not.toBe('blocked')
    if (read !== 'blocked') read.turn.done()
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(JSON.parse(s.f.ib.logs[1]!.stateJson).provisional).toBe(true)
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.kinds()).toEqual(['morning', 'resend', 'resend'])
    expect(s.sent).toHaveLength(2)
    const lines = s.sent[1]!.split('\n')
    expect(lines[1]).toBe(t('ib-orders-replace', 'en'))
    expect(lines[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(JSON.parse(s.f.ib.logs[2]!.stateJson).provisional).toBe(false)
  })

  test('two tickers, a price for one only: that ticker\'s run is replaced, the other\'s stays provisional with no row and no message', async () => {
    const s = await premarketSetup()
    const soxl = await addIbRun(s.f, 'SOXL', 'So')
    await seedCloses(s.f, 'SOXL', [[IB_PREV, 100_000n]])
    await s.pass('04:30')
    expect(s.sent).toHaveLength(2)
    s.deps.fetchPriceOfToday = async (tk, d) => (tk === 'TQQQ' ? priceOfToday(101_000n, d) : null)
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(soxl)).toEqual(['morning'])
    expect(s.sent).toHaveLength(3)
    expect(await s.sentNow(soxl)).toBe('same')
  })

  test('a paused run on the ticker gets nothing but its paused row; the active one is replaced', async () => {
    const s = await premarketSetup()
    const paused = await addIbRun(s.f, 'TQQQ', 'T2')
    await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
    await s.pass('04:30')
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual({ ...NONE, paused: 1 })
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(paused)).toEqual(['paused'])
    expect(s.sent).toHaveLength(2)
  })

  test('a ticker with a split that cannot be recorded neither stores nor sends: the provisional orders stand', async () => {
    const restore = silence()
    try {
      const s = await premarketSetup()
      await s.pass('04:30')
      s.deps.fetchLastClose = async () => ({ date: IB_PREV, close: 100_000n, splits: [{ date: IB_TODAY, numerator: 2, denominator: 1 }] })
      s.deps.recordSplits = makeSplitRecorder({ cycleStarts: async () => [], fetchBars: async () => { throw new Error('bars down') }, repos: s.f.repos, today: s.deps.today })
      const asked = s.preCalls.length
      s.price.value = 101_000n
      expect(await s.pass('05:00')).toEqual(NONE)
      expect(s.f.priceSplits).toEqual([])
      expect(s.f.ib.refs).toEqual([])
      expect(s.preCalls).toHaveLength(asked)
      expect(s.kinds()).toEqual(['morning'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('the same lines: a price equal to the last close is stored at 05:00 and nothing is sent; a late fill typed at 06:30 changes the plan; the 07:00 pass sends nothing', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.price.value = 100_000n
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toHaveLength(1)
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('same')
    s.at('06:30')
    await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
    expect(await s.pass('07:00', true)).toBe('idle')
    expect(s.kinds()).toEqual(['morning'])
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('differs')
  })

  test('from 09:30 the step stores the price and sends nothing', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.price.value = 101_000n
    expect(await s.pass('09:30')).toEqual(NONE)
    expect(s.f.ib.refs).toHaveLength(1)
    expect(s.kinds()).toEqual(['morning'])
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('differs')
  })
})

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
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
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
      s.deps.fetchPriceOfToday = async (_t, d) => (++calls === 1 ? null : priceOfToday(505_000n, d))
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...NONE, skipped: 1 })
      expect(calls).toBe(1)
      expect(s.f.ib.refs).toEqual([])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...NONE, waiting: 1 })
      expect(calls).toBe(2)
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    } finally {
      restore()
    }
  })
})
