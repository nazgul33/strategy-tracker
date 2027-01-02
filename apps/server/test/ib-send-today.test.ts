import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { markCancelledLocked } from '../src/domain/ib/cancel-day'
import { noteClosedAnswer } from '../src/domain/ib/closed-answer'
import { nyNowOf } from '../src/domain/ib/order-day'
import { setIbStatus } from '../src/domain/ib/runs'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { sendIbToday } from '../src/wire/ib-send-today'
import type { NoOrdersWhy } from '../src/domain/today-answer'
import { IB_TODAY, seedCloses, silence } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'

const none = (why: NoOrdersWhy) => ({ kind: 'none', why }) as const

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** An active run with no part of today, at 06:00 New York with a price of today. */
async function waiting(price: bigint | null = 100_000n) {
  const s = await premarketSetup()
  s.price.value = price
  s.at('06:00')
  const send = (id: number = s.runId) => sendIbToday(pauseDepsOf(s.deps), id)
  const parts = async () => (await s.f.repos.ibDayPlanRepo.forDates(s.runId, [IB_TODAY])).length
  const status = async (to: 'active' | 'paused') => {
    if (to === 'active') await s.f.repos.ibHoldRepo.closeOpen(s.runId, IB_TODAY)
    if (to === 'active') return s.f.repos.ibRunRepo.updateStatus(s.runId, 'active')
    await setIbStatus((await s.f.repos.ibRunRepo.get(s.runId))!, 'paused', { repos: s.f.repos, now: nyNowOf(s.deps) })
  }
  return { ...s, send, parts, status }
}

describe('sendIbToday', () => {
  test('sent: the run has no row of today yet and there is a price', async () => {
    const s = await waiting()
    expect(await s.send()).toEqual({ kind: 'sent', same: false })
    expect([await s.parts(), s.sent.length]).toEqual([2, 1])
  })

  test('already-out: the day\'s orders went out', async () => {
    const s = await waiting()
    await s.pass('06:00')
    expect(await s.send()).toEqual(none('already-out'))
    expect(s.sent).toHaveLength(1)
  })

  test('own-pause: his pause voided the orders of today', async () => {
    const s = await waiting()
    await s.pass('06:00')
    await s.status('paused')
    await s.status('active')
    expect(await s.send()).toEqual(none('own-pause'))
  })

  test('after-close', async () => {
    const s = await waiting()
    s.at('16:00')
    expect(await s.send()).toEqual(none('after-close'))
    expect(await s.parts()).toBe(0)
  })

  test.each(['00:30', '04:10'])('before-morning at %s: nothing is fixed and no price is stored', async (hhmm) => {
    const s = await waiting()
    s.at(hhmm)
    expect(await s.send()).toEqual(none('before-morning'))
    expect([await s.parts(), s.sent.length, s.f.ib.refs.length]).toEqual([0, 0, 0])
  })

  test('not-trading', async () => {
    const s = await waiting()
    s.deps.today = () => '2026-12-12'
    s.at('06:00', '2026-12-12')
    expect(await s.send()).toEqual(none('not-trading'))
  })

  test('no-price: nothing is sent on the last close', async () => {
    const s = await waiting(null)
    expect(await s.send()).toEqual(none('no-price'))
    expect([await s.parts(), s.sent.length]).toEqual([0, 0])
  })

  test('prices-pending: a split of the ticker waits to be recorded, and no price is stored', async () => {
    const s = await waiting()
    s.f.pendingSplits.push({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: 0, lastTriedAtMs: 0 })
    expect(await s.send()).toEqual(none('prices-pending'))
    expect([await s.parts(), s.f.ib.refs.length]).toEqual([0, 0])
  })

  test('inactive: a paused run, and no such run', async () => {
    const s = await waiting()
    await s.status('paused')
    expect(await s.send()).toEqual(none('inactive'))
    expect(await s.send(999_999)).toEqual(none('inactive'))
    expect(await s.parts()).toBe(0)
  })
})

describe('sendIbToday: why no orders go out', () => {
  /** The morning's list went out, then a split of today voided it. */
  async function voided() {
    const s = await waiting()
    await s.pass('06:00')
    await markCancelledLocked(s.f.repos, s.runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
    return s
  }

  test('split-open: a split voided the day and its question is still open', async () => {
    const s = await voided()
    await s.f.repos.splitEventRepo.put({
      runId: s.runId, effectiveOn: IB_TODAY, found: 'jump', numerator: null, denominator: null, seen: null, was: 'active', openedAt: 1,
      toldAt: null, askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null,
    })
    expect(await s.send()).toEqual(none('split-open'))
    expect(s.sent).toHaveLength(1)
  })

  test('blocked: a day voided with no split of the run open or closed gets no new list', async () => {
    const s = await voided()
    expect(await s.send()).toEqual(none('blocked'))
    expect(s.sent).toHaveLength(1)
  })

  test('blocked, not no-price: the outside calendar said closed, so no price is looked at', async () => {
    const s = await waiting()
    noteClosedAnswer(s.f.repos, IB_TODAY)
    expect(await s.send()).toEqual(none('blocked'))
    expect([s.f.ib.refs.length, s.sent.length]).toEqual([0, 0])
  })

  test.each([[null, 'blocked'], ['2026-12-01', 'split-open']] as const)('a split the calendar lists, pauses counting from %s: %s', async (from, why) => {
    const s = await waiting()
    if (from !== null) s.f.settings[SPLIT_PAUSE_FROM] = from
    s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
    expect(await s.send()).toEqual(none(why))
    expect(s.sent).toEqual([])
  })

  test.each([['with a price', 100_000n], ['with none', null]] as const)('blocked: the run is held, %s', async (_name, price) => {
    const s = await waiting(price)
    await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: IB_TODAY, toDate: null, reason: 'owner' })
    expect(await s.send()).toEqual(none('blocked'))
    expect([await s.parts(), s.sent.length]).toEqual([0, 0])
  })

  test('failed: nothing blocks the day, and the write of the list throws', async () => {
    const s = await waiting()
    s.f.repos.ibDayPlanRepo.fix = async () => { throw new Error('db down') }
    expect(await s.send()).toEqual(none('failed'))
    expect(s.sent).toEqual([])
  })

  test.each([
    [IB_TODAY, '14:59', 'no-price'], [IB_TODAY, '15:00', 'no-more-passes'], [IB_TODAY, '15:59', 'no-more-passes'],
    ['2026-12-24', '11:59', 'no-price'], ['2026-12-24', '12:00', 'no-more-passes'],
  ] as const)('no price on %s at %s: %s', async (day, hhmm, why) => {
    const s = await waiting(null)
    await seedCloses(s.f, 'TQQQ', [['2026-12-23', 100_000n]])
    s.deps.today = () => day
    s.at(hhmm, day)
    expect(await s.send()).toEqual(none(why))
    expect(s.sent).toEqual([])
  })

  test('split-open: the price look of this send stops the run for a split', async () => {
    const s = await waiting(50_000n)
    s.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    expect(await s.send()).toEqual(none('split-open'))
    expect((await s.f.repos.ibRunRepo.get(s.runId))!.status).toBe('paused')
    expect(await s.parts()).toBe(0)
  })
})
