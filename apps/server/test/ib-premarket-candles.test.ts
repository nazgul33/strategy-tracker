import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { orderDayPlan } from '../src/domain/ib/resend'
import { nyNowOf } from '../src/domain/ib/order-day'
import type { CollectOutcome } from '../src/market/price-bars'
import { referenceAfterCandles } from '../src/wire/ib-premarket'
import { IB_PREV, IB_TODAY, addIbRun, ibFill } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'
import { deferred } from './deferred'
import { nyInstant } from '../src/sim/ib-sim-prices'

const STORED: Record<string, CollectOutcome> = { TQQQ: 'stored' }
const yes = () => true
const epoch = (hhmm: string): number => Date.parse(`${IB_TODAY}T${hhmm}:00-05:00`) / 1000
const REF = { ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') } as const

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

// A provisional 04:30 pass with no price, the 04:00 candle stored later, as the candle run finds it.
async function afterProvisional(close = 101_000n) {
  const s = await premarketSetup()
  await s.pass('04:30')
  s.candle(close)
  s.at('04:33')
  return s
}

describe('the candle job stores the day\'s reference price from the 04:00 candle', () => {
  test('stored at 04:33: the candle\'s close is stored, one resend row whose moment is 04:33 and whose message has the reason line; answers 1', async () => {
    const s = await afterProvisional()
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(1)
    expect(s.f.ib.refs).toEqual([REF])
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect((await s.f.repos.ibDayLogRepo.listSent(s.runId, IB_TODAY)).map((r) => r.sentAt)).toEqual([epoch('04:30'), epoch('04:33')])
    expect(s.sent).toHaveLength(2)
    const lines = s.sent[1]!.split('\n')
    expect(lines[1]).toBe(t('ib-orders-replace', 'en'))
    expect(lines[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(s.sent[1]).toContain('$11.11')
    expect(await s.sentNow()).toBe('same')
  })

  test('at 09:29 it replaces; at 09:30 it stores and sends nothing, and the run reads sent differs', async () => {
    const early = await afterProvisional()
    early.at('09:29')
    expect(await referenceAfterCandles(early.deps, STORED, yes)).toBe(1)
    expect(early.kinds()).toEqual(['morning', 'resend'])

    const late = await afterProvisional()
    late.at('09:30')
    expect(await referenceAfterCandles(late.deps, STORED, yes)).toBe(0)
    expect(late.f.ib.refs).toEqual([REF])
    expect(late.kinds()).toEqual(['morning'])
    expect(late.sent).toHaveLength(1)
    expect(await late.sentNow()).toBe('differs')
  })

  test('an outcome other than stored (split-pending, terms-changed, failed): nothing stored, no provider request', async () => {
    const s = await afterProvisional()
    const asked = s.preCalls.length
    for (const outcome of ['split-pending', 'terms-changed', 'failed'] as const) expect([outcome, await referenceAfterCandles(s.deps, { TQQQ: outcome }, yes)]).toEqual([outcome, 0])
    expect(s.f.ib.refs).toEqual([])
    expect(s.preCalls).toHaveLength(asked)
    expect(s.sent).toHaveLength(1)
  })

  test('after 16:00 the order day is tomorrow: 0, nothing stored, no request', async () => {
    const s = await afterProvisional()
    s.at('16:01')
    const asked = s.preCalls.length
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(0)
    expect(s.f.ib.refs).toEqual([])
    expect(s.preCalls).toHaveLength(asked)
  })

  test('does not wait for a running pass: the price is stored at once, the replacement goes out after the pass\'s message', async () => {
    const s = await premarketSetup()
    const { promise: gate, release } = deferred()
    const { promise: gateReached, release: reached } = deferred()
    const inner = s.deps.send
    s.deps.send = async (...args) => { reached(); await gate; return inner(...args) }
    const pass = s.pass('04:30')
    await gateReached // the pass has logged its provisional orders and holds their message
    s.candle(101_000n)
    s.at('04:33')
    // The step stores the price without waiting for the pass; the gate is the insert itself, not a timer.
    const { promise: storedRef, release: stored } = deferred()
    const insertIfAbsent = s.f.repos.ibRefPriceRepo.insertIfAbsent.bind(s.f.repos.ibRefPriceRepo)
    s.f.repos.ibRefPriceRepo.insertIfAbsent = async (row) => { const inserted = await insertIfAbsent(row); stored(); return inserted }
    const step = referenceAfterCandles(s.deps, STORED, yes)
    await storedRef
    expect(s.f.ib.refs).toEqual([REF])
    expect(s.sent).toHaveLength(0)
    release()
    await pass
    expect(await step).toBe(1)
    expect(s.sent).toHaveLength(2)
    expect(s.sent[0]).toContain(t('ib-provisional', 'en'))
    expect(s.sent[1]!.split('\n')[1]).toBe(t('ib-orders-replace', 'en'))
  })

  test('stillCurrent false: nothing stored', async () => {
    const s = await afterProvisional()
    expect(await referenceAfterCandles(s.deps, STORED, () => false)).toBe(0)
    expect(s.f.ib.refs).toEqual([])
    expect(s.kinds()).toEqual(['morning'])
  })

  test('a paused run\'s ticker is stored and sent nothing; resumed at 07:15 its plan is final at once', async () => {
    const s = await afterProvisional()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(0)
    expect(s.f.ib.refs).toEqual([REF])
    expect(s.kinds()).toEqual(['morning'])
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'active', null)
    s.at('07:15')
    const read = await orderDayPlan((await s.f.repos.ibRunRepo.get(s.runId))!, { repos: s.f.repos, now: nyNowOf(s.deps) })
    expect(read.plan.provisional).toBe(false)
    expect(read.plan.ref).toEqual({ price: 101_000n, source: 'premarket' })
  })

  test('call B: a reference already stored (by a pass, the button or an earlier run) sends nothing, whatever the plan', async () => {
    const s = await afterProvisional()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 102_000n, source: 'premarket' })
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(0)
    expect(s.f.ib.refs).toEqual([{ ...REF, price: 102_000n, pricedAt: null }])
    expect(s.kinds()).toEqual(['morning'])
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('differs')
  })

  test('the same lines: stored at 04:33, nothing sent; a fill typed at 07:00; the 07:03 to 09:03 steps and the 05:00 to 07:00 passes send nothing; sent differs', async () => {
    const s = await afterProvisional(100_000n)
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(0)
    expect(s.f.ib.refs).toEqual([{ ...REF, price: 100_000n }])
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('same')
    s.at('07:00')
    await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
    for (const hhmm of ['07:03', '07:33', '08:03', '08:33', '09:03']) {
      s.at(hhmm)
      expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(0)
    }
    for (const [hhmm, last] of [['05:00', false], ['06:00', false], ['07:00', true]] as const) await s.pass(hhmm, last)
    expect(s.kinds()).toEqual(['morning'])
    expect(s.sent).toHaveLength(1)
    expect(await s.sentNow()).toBe('differs')
  })

  test('a throw of the run list is logged under [ib-reference] and answers 0; repositories without IB answer 0', async () => {
    const s = await afterProvisional()
    const list = s.f.repos.ibRunRepo.list
    s.f.repos.ibRunRepo.list = async () => { throw new Error('list down') }
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(0)
    expect(errors.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('[ib-reference]'))).toEqual(['[ib-reference] step failed: Error: list down'])
    s.f.repos.ibRunRepo.list = list
    const bare = { ...s.deps, repos: { ...s.deps.repos, ibRunRepo: undefined } } as unknown as typeof s.deps
    expect(await referenceAfterCandles(bare, STORED, yes)).toBe(0)
    expect(s.f.ib.refs).toEqual([])
  })

  // Review Focus 4 and 5
  test('the clock moves to 09:30 when the first run\'s message is sent: the second run on the ticker is not sent and reads sent differs', async () => {
    const s = await premarketSetup()
    const second = await addIbRun(s.f, 'TQQQ', 'T2')
    await s.pass('04:30')
    s.candle(101_000n)
    s.at('09:29')
    const inner = s.deps.send
    s.deps.send = async (...args) => { await inner(...args); s.at('09:30') }
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(1)
    expect(s.f.ib.refs).toEqual([REF])
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(second)).toEqual(['morning'])
    expect(await s.sentNow(second)).toBe('differs')
  })

  test('a run created with " tqqq " matches the outcome key TQQQ; a stored ticker with no IB run stores nothing', async () => {
    const s = await premarketSetup()
    const spaced = await addIbRun(s.f, ' tqqq ', 'T2')
    await s.pass('04:30')
    s.candle(101_000n)
    s.candle(5_000n, IB_TODAY, 'ZZZZ')
    s.at('04:33')
    const asked = s.preCalls.length
    expect(await referenceAfterCandles(s.deps, { ZZZZ: 'stored' }, yes)).toBe(0)
    expect(s.f.ib.refs).toEqual([])
    expect(s.preCalls).toHaveLength(asked)
    expect(await referenceAfterCandles(s.deps, STORED, yes)).toBe(2)
    expect(s.f.ib.refs).toEqual([REF])
    expect(s.kinds(s.runId)).toEqual(['morning', 'resend'])
    expect(s.kinds(spaced)).toEqual(['morning', 'resend'])
  })
})
