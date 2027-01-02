import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, priceOfToday, seedCloses, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'
import { lastState, premarketSetup, sentOnLastClose } from './ib-premarket-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const REF = { ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') } as const

describe('the IB pass stores the day\'s price before it plans', () => {
  test('the price stored in the pass is the plan\'s, and one orders message goes out', async () => {
    const { deps, f, preCalls, sent, price } = await premarketSetup()
    price.value = 101_000n
    await runIbMorning(deps, { kind: 'early' })
    expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
    expect(sent).toHaveLength(1)
    expect(f.ib.refs[0]).toMatchObject({ price: 101_000n, source: 'premarket' })
  })

  test('two runs on one ticker: one request, one price, both sent', async () => {
    const { deps, f, preCalls, sent, price } = await premarketSetup()
    price.value = 101_000n
    await addIbRun(f, 'TQQQ', 'Two')
    await runIbMorning(deps, { kind: 'early' })
    expect(preCalls).toHaveLength(1)
    expect(sent).toHaveLength(2)
  })

  test('a price in a split band pauses every run of the ticker before any is sent', async () => {
    const { deps, f, runId, price } = await premarketSetup()
    f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    price.value = 50_000n
    const second = await addIbRun(f, 'TQQQ', 'Two')
    for (const id of [runId, second]) await ibFill(f, id, 'buy', 10, 100_000n, IB_PREV)
    expect(await runIbMorning(deps, { kind: 'early' })).toMatchObject({ sent: 0, paused: 2 })
    expect((await f.repos.ibRunRepo.list()).map((r) => r.holdReason)).toEqual(['split-suspected', 'split-suspected'])
    expect(f.ib.logs.filter((l) => l.kind === 'morning')).toEqual([])
  })

  test('no price at 04:30: nothing stored, no orders go out, and each pass asks once', async () => {
    const s = await premarketSetup()
    expect(await s.pass('04:30')).toEqual({ ...NONE, skipped: 1 })
    expect(s.f.ib.refs).toEqual([])
    expect(s.kinds()).toEqual(['skipped'])
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(t('ib-skipped-no-price', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
    const asked = [s.preCalls.length]
    for (const hhmm of ['05:00', '06:00']) {
      expect(await s.pass(hhmm)).toEqual({ ...NONE, waiting: 1 })
      asked.push(s.preCalls.length)
    }
    expect(asked).toEqual([1, 2, 3])
    expect(await s.pass('07:00', true)).toEqual({ ...NONE, waiting: 1 })
    expect(s.preCalls).toHaveLength(4)
    expect(s.sent).toHaveLength(1)
    expect(s.f.ib.refs).toEqual([])
  })

  test.each(['provider', 'candle'] as const)('a price at 05:00 (from the %s): the step stores it and the waiting run\'s orders go out', async (source) => {
    const s = await premarketSetup()
    await s.pass('04:30')
    if (source === 'provider') s.price.value = 101_000n
    else s.candle(101_000n) // no price of today: the close of the stored 04:00 candle is taken
    expect(await s.pass('05:00')).toEqual({ ...NONE, sent: 1 })
    expect(s.f.ib.refs).toEqual([REF])
    expect(s.kinds()).toEqual(['skipped', 'morning'])
    expect(s.sent).toHaveLength(2)
    expect(await s.sentNow()).toBe('same')
  })

  // Run A's parts are an old day's (sent on the last close before this change), so the pass that finds them differing from the stored price tells it.
  // The case needs a served run with no price stored, which only such a day is.
  test('a run created at 04:45 on the ticker: the 05:00 pass stores the price and plans it on it, the served run is sent no orders, only told that they differ', async () => {
    const s = await premarketSetup()
    await sentOnLastClose(s, s.runId)
    s.at('04:45')
    const b = await addIbRun(s.f, 'TQQQ', 'T2')
    const before = s.preCalls.length
    s.price.value = 101_000n
    expect(await s.pass('05:00')).toEqual({ ...NONE, sent: 1 })
    expect(s.preCalls.length - before).toBe(1)
    expect(s.kinds(s.runId)).toEqual(['morning', 'changed'])
    expect(s.kinds(b)).toEqual(['morning'])
    expect(lastState(s.f, b).provisional).toBe(false)
    expect(s.sent).toHaveLength(2)
    expect(s.sent[1]).toContain('no longer match the books')
  })

  test('two tickers, a price for one only: that ticker\'s price is stored, the other\'s is not', async () => {
    const s = await premarketSetup()
    await addIbRun(s.f, 'SOXL', 'So')
    await seedCloses(s.f, 'SOXL', [[IB_PREV, 100_000n]])
    s.deps.fetchPriceOfToday = async (tk, d) => (tk === 'TQQQ' ? priceOfToday(101_000n, d) : null)
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 1, skipped: 1 })
    expect(s.f.ib.refs).toEqual([REF])
  })

  test('a paused run\'s ticker is looked at too: its price is stored', async () => {
    const s = await premarketSetup()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    s.price.value = 101_000n
    expect(await s.pass('04:30')).toEqual({ ...NONE, paused: 1 })
    expect(s.preCalls).toEqual([['TQQQ', IB_TODAY]])
    expect(s.f.ib.refs).toEqual([REF])
  })

  test('a ticker with a split that cannot be recorded neither stores nor sends', async () => {
    const restore = silence()
    try {
      const s = await premarketSetup()
      await sentOnLastClose(s, s.runId)
      s.deps.fetchLastClose = async () => ({ date: IB_PREV, close: 100_000n, splits: [{ date: IB_TODAY, numerator: 2, denominator: 1 }] })
      s.deps.recordSplits = makeSplitRecorder({ cycleStarts: async () => [], fetchBars: async () => { throw new Error('bars down') }, repos: s.f.repos, today: s.deps.today })
      const asked = s.preCalls.length
      s.price.value = 101_000n
      expect(await s.pass('05:00')).toEqual(NONE)
      expect(s.f.priceSplits).toEqual([])
      expect(s.f.ib.refs).toEqual([])
      expect(s.preCalls).toHaveLength(asked)
      expect(s.kinds()).toEqual(['morning'])
      expect(s.sent).toEqual([])
    } finally {
      restore()
    }
  })
})

describe('inside a pass only the jump look before the loop stores the day\'s price', () => {
  test('a price that appears after the step is not stored by the loop: both runs wait for the next pass', async () => {
    const s = await premarketSetup()
    const b = await addIbRun(s.f, 'TQQQ', 'T2')
    // The step of the 04:30 pass finds no price; any later request of that pass would find one, and its run would be sent.
    Object.defineProperty(s.price, 'value', { get: () => (s.preCalls.length > 1 ? 101_000n : null), configurable: true })
    expect(await s.pass('04:30')).toEqual({ ...NONE, skipped: 2 })
    expect(s.preCalls).toHaveLength(1)
    expect(s.f.ib.refs).toEqual([])
    expect([s.kinds(), s.kinds(b)]).toEqual([['skipped'], ['skipped']])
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
      expect(s.f.ib.refs).toEqual([{ ...REF, price: 505_000n }])
    } finally {
      restore()
    }
  })
})
