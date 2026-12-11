import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { orderDayPlan } from '../src/domain/ib/resend'
import { nyNowOf } from '../src/domain/ib/order-day'
import { IB_PREV, IB_TODAY, addIbRun, ibFill } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'

const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const JUMP = 50_500n // $5.05 against the last close of $10.00

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

/** Two active runs on TQQQ: A holds 10 shares (bought at the last close), B holds none. */
async function twoRuns() {
  const s = await premarketSetup()
  await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
  const b = await addIbRun(s.f, 'TQQQ', 'T2')
  return { s, a: s.runId, b }
}
const holdMessage = (m: string) => m.includes(t('ib-split-head-premarket', 'en', { name: 'Tq', ticker: 'TQQQ' }))

describe('a jump morning with a run that holds shares and one with none (the owner\'s decision 6)', () => {
  test('at 04:30: A is held with one hold message; B is sent its orders on the pre-market price, with no hold', async () => {
    const { s, a, b } = await twoRuns()
    s.price.value = JUMP
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 1, paused: 0 })
    expect(s.f.ib.holds.map((h) => h.runId)).toEqual([a])
    expect((await s.f.repos.ibRunRepo.get(a))!.status).toBe('paused')
    expect(s.kinds(a)).toEqual(['paused'])
    expect(s.kinds(b)).toEqual(['morning'])
    const { plan } = await orderDayPlan((await s.f.repos.ibRunRepo.get(b))!, { repos: s.f.repos, now: nyNowOf(s.deps) })
    expect(plan).toMatchObject({ blocked: null, provisional: false, ref: { price: JUMP, source: 'premarket' } })
    expect(s.sent).toHaveLength(2)
    expect(s.sent.filter(holdMessage)).toHaveLength(1)
    const orders = s.sent.find((m) => !holdMessage(m))!
    expect(orders).toContain(`Infinite Buying orders for ${IB_TODAY}`)
    expect(orders).toContain(t('ib-ref-premarket', 'en', { price: '$5.05' }))
    expect(orders).not.toContain(t('ib-provisional', 'en'))
    expect(await s.sentNow(b)).toBe('same')
  })

  test('provisional at 04:30, the price at 05:00: A is held, B\'s provisional orders are replaced once', async () => {
    const { s, a, b } = await twoRuns()
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 2 })
    expect(s.sent).toHaveLength(2)
    s.price.value = JUMP
    expect(await s.pass('05:00')).toEqual(NONE)
    expect((await s.f.repos.ibRunRepo.get(a))!.status).toBe('paused')
    expect(s.f.ib.holds.map((h) => h.runId)).toEqual([a])
    expect(s.kinds(a)).toEqual(['morning', 'paused'])
    expect(s.kinds(b)).toEqual(['morning', 'resend'])
    expect(s.sent).toHaveLength(4)
    expect(s.sent.filter(holdMessage)).toHaveLength(1)
    const hold = s.sent.find(holdMessage)!
    expect(hold).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
    const replacement = s.sent[3]!.split('\n')
    expect(replacement[1]).toBe(t('ib-orders-replace', 'en'))
    expect(replacement[2]).toBe(t('ib-orders-replace-provisional', 'en'))
    expect(await s.pass('06:00')).toEqual(NONE)
    expect(s.sent).toHaveLength(4)
    expect(await s.sentNow(b)).toBe('same')
  })
})
