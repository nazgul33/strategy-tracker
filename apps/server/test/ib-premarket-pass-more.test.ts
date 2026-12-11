import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { logIbPlan } from '../src/domain/ib/resend'
import { nyNowOf } from '../src/domain/ib/order-day'
import { makeSplitRecorder } from '../src/market/splits'
import { IB_PREV, IB_TODAY, addIbRun, seedCloses, silence } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }

describe('the IB passes replace provisional orders once the day\'s price is stored: the edges', () => {
  test('a run paused after its provisional 04:30 send and resumed after the 05:00 store is not sent by itself; Resend sends with the reason line', async () => {
    const s = await premarketSetup()
    await addIbRun(s.f, 'TQQQ', 'T2')
    await s.pass('04:30')
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    s.price.value = 101_000n
    await s.pass('05:00')
    expect(s.f.ib.refs).toHaveLength(1)
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'active', null)
    s.at('05:30')
    expect(await s.pass('06:00')).toEqual(NONE)
    expect(s.kinds()).toEqual(['morning'])
    expect(await s.sentNow()).toBe('differs')
    const sentBefore = s.sent.length
    const read = await logIbPlan((await s.f.repos.ibRunRepo.get(s.runId))!, 'en', { repos: s.f.repos, now: nyNowOf(s.deps) })
    if (read === 'blocked') throw new Error('blocked')
    read.turn.done()
    expect(s.sent).toHaveLength(sentBefore)
    expect(read.chunks.join('\n').split('\n').slice(1, 3)).toEqual([t('ib-orders-replace', 'en'), t('ib-orders-replace-provisional', 'en')])
    expect(s.kinds()).toEqual(['morning', 'resend'])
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
    s.deps.fetchPreMarketPrice = async (tk) => (tk === 'TQQQ' ? 101_000n : null)
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(soxl)).toEqual(['morning'])
    expect(s.sent).toHaveLength(3)
    expect(await s.sentNow(soxl)).toBe('same')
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

  test('no pre-market price at 05:00 but the day\'s 04:00 candle is stored: its close is stored as premarket and one replacement is sent', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.candle(101_000n)
    expect(s.price.value).toBeNull()
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(s.sent).toHaveLength(2)
    expect(s.sent[1]!.split('\n')[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(s.sent[1]).toContain(t('ib-ref-premarket', 'en', { price: '$10.10' }))
  })

  test('a pre-market fetch that throws at 05:00 with no candle stored: nothing stored, nothing sent, the pass answers as before', async () => {
    const restore = silence()
    try {
      const s = await premarketSetup()
      await s.pass('04:30')
      s.price.value = 'throw'
      expect(await s.pass('05:00')).toEqual(NONE)
      expect(s.f.ib.refs).toEqual([])
      expect(s.kinds()).toEqual(['morning'])
      expect(s.sent).toHaveLength(1)
      expect(await s.sentNow()).toBe('same')
    } finally {
      restore()
    }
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
