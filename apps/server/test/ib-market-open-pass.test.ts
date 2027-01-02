// "The market is open": the passes on a day the outside calendar calls closed, and the pass for one run.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { closedAnswer } from '../src/domain/ib/closed-answer'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { crossCheckOncePerDay } from '../src/pipeline/cross-check'
import { runIbMorning } from '../src/pipeline/ib-day'
import { cancelDueDays } from '../src/wire/ib-due-cancels'
import { openMarket } from '../src/wire/ib-market-open'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, priceOfToday, silence } from './ib-day-fixture'
import { fixedDay, fixSent, holdingDay } from './ib-plan-fixture'

const CLOSED = { agree: false, remoteOpen: false }
const closedDay = (o: Parameters<typeof holdingDay>[0] = {}) => holdingDay({ crossCheck: async () => CLOSED, ...o })
type Day = Awaited<ReturnType<typeof holdingDay>>

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const mark = (d: Day, runId = d.runId) => d.f.repos.ibDayNoticeRepo.put(runId, IB_TODAY, 'market-open')
const planned = (d: Day) => [...new Set(d.f.ib.plans.map((p) => p.runId))]
const logsOf = (d: Day, runId: number) => d.f.ib.logs.filter((l) => l.runId === runId).map((l) => l.kind)
const button = (runId: number, name: string) => [{ text: `The market is open: ${name}`, callback_data: `ib:mo:${runId}:${IB_TODAY}` }]
const keyboard = (...rows: ReturnType<typeof button>[]) => ({ reply_markup: { inline_keyboard: rows } })
const text = (key: 'ib-market-closed' | 'ib-market-closed-some') => t(key, 'en', { date: IB_TODAY })
const PRESS = 'If the market is open, press "The market is open" for each run below, or on its page.'
/** The text of a message that has a button under it. */
const pressable = (key: Parameters<typeof text>[0]) => `${text(key)} ${PRESS}`

describe('the closed-market message', () => {
  test('a closed answer: nothing is written and the message has one button per waiting run', async () => {
    const d = await closedDay()
    const second = await addIbRun(d.f, 'SOXL', 'So')
    const paused = await addIbRun(d.f, 'UPRO', 'Pa')
    await d.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
    expect(await runIbMorning(d.deps, { kind: 'early' })).toBe('market-closed')
    expect([d.f.ib.plans, d.f.ib.logs]).toEqual([[], []])
    expect(d.sent).toEqual([pressable('ib-market-closed')])
    expect(d.sentExtras).toEqual([keyboard(button(d.runId, 'Tq'), button(second, 'So'))])
    expect(d.f.notifications).toHaveLength(1)
  })

  test('with only a paused run the message has no buttons', async () => {
    const d = await closedDay()
    await d.f.repos.ibRunRepo.updateStatus(d.runId, 'paused', null)
    expect(await runIbMorning(d.deps, { kind: 'early' })).toBe('market-closed')
    expect(d.sent).toEqual([text('ib-market-closed')])
    expect(d.sent[0]).not.toContain('If the market is open')
    expect(d.sentExtras).toEqual([undefined])
  })

  test.each(['cancelled', 'undelivered'] as const)('with no button the message does not say to press one: a %s day', async (how) => {
    const d = await closedDay()
    if (how === 'cancelled') d.f.ib.cancels.push({ runId: d.runId, tradeDate: IB_TODAY, by: { cause: 'pause' } })
    else await d.f.repos.ibDayLogRepo.setDelivery((await fixSent(d.f.repos, d.runId, IB_TODAY)).logId, 'none')
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('market-closed')
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]).toContain('the market is closed today')
    expect(d.sent[0]).not.toContain('If the market is open')
    expect(d.sentExtras).toEqual([undefined])
  })

  test('a run whose orders are fixed (undelivered) or whose day is cancelled gets no button', async () => {
    const d = await closedDay()
    d.chats.down = true
    const logged = await fixSent(d.f.repos, d.runId, IB_TODAY)
    await d.f.repos.ibDayLogRepo.setDelivery(logged.logId, 'none')
    d.chats.down = false
    const voided = await addIbRun(d.f, 'UPRO', 'Vo')
    d.f.ib.cancels.push({ runId: voided, tradeDate: IB_TODAY, by: { cause: 'pause' } })
    const waiting = await addIbRun(d.f, 'SOXL', 'So')
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('market-closed')
    expect(d.sent).toEqual([pressable('ib-market-closed-some')])
    expect(d.sentExtras).toEqual([keyboard(button(waiting, 'So'))])
  })
})

describe('a pass on a closed answer with a marked run', () => {
  test('the next pass serves the marked run although the answer is still closed', async () => {
    const d = await closedDay()
    await mark(d)
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
    expect(planned(d)).toEqual([d.runId])
    expect(d.sent).toHaveLength(1) // the orders: no run waits, so no closed-market message
  })

  test('a press for one of three leaves the others alone, and the next pass tells the two that wait and serves the marked one', async () => {
    const d = await closedDay()
    const so = await addIbRun(d.f, 'SOXL', 'So')
    const up = await addIbRun(d.f, 'UPRO', 'Up')
    expect(await openMarket(d.deps, d.runId)).toBe('sent')
    expect(planned(d)).toEqual([d.runId])
    expect([logsOf(d, so), logsOf(d, up)]).toEqual([[], []])
    expect(d.sent).toHaveLength(1)
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('idle') // the marked run is served
    expect(d.sent.slice(1)).toEqual([pressable('ib-market-closed-some')])
    expect(d.sentExtras.at(-1)).toEqual(keyboard(button(so, 'So'), button(up, 'Up')))
    expect(planned(d)).toEqual([d.runId])
    expect([logsOf(d, so), logsOf(d, up)]).toEqual([[], []])
  })

  test('the marked run\'s undelivered orders are sent again', async () => {
    const d = await closedDay()
    const other = await addIbRun(d.f, 'SOXL', 'So')
    d.chats.down = true
    expect(await openMarket(d.deps, d.runId)).toBe('sent')
    d.chats.down = false
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toMatchObject({ sent: 1, failed: 0 })
    expect(logsOf(d, d.runId)).toEqual(['morning', 'resend'])
    expect(logsOf(d, other)).toEqual([])
    expect(d.sent.filter((s) => s.includes('Reference price'))).toHaveLength(1)
  })
})

describe('a marked run that is paused later', () => {
  const pause = (d: Day) => d.req('PATCH', `/api/ib/runs/${d.runId}`, { status: 'paused' })
  const ofRun = (d: Day) => d.f.notifications.filter((n) => n.runId === d.runId).length

  test('its undelivered cancel message is sent again on a closed answer, with no new part and no orders', async () => {
    const d = await closedDay()
    expect(await openMarket(d.deps, d.runId)).toBe('sent')
    d.chats.down = true
    expect((await pause(d)).status).toBe(200)
    d.chats.down = false
    const parts = structuredClone(d.f.ib.plans)
    const before = d.sent.length
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toMatchObject({ sent: 1, failed: 0 })
    expect(d.sent.slice(before)).toEqual([expect.stringContaining('Cancel at your broker')])
    expect(d.f.ib.plans).toEqual(parts)
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('idle')
  })

  test('with nothing fixed it gets its paused row, and no part or orders', async () => {
    const d = await closedDay()
    await mark(d)
    await d.f.repos.ibRunRepo.updateStatus(d.runId, 'paused', null)
    expect(await runIbMorning(d.deps, { kind: 'early' })).toMatchObject({ sent: 0, paused: 1 })
    expect(logsOf(d, d.runId)).toEqual(['paused'])
    expect(d.f.ib.plans).toEqual([])
    expect(d.sent).toEqual([])
  })

  test('an unmarked paused run gets nothing on a closed answer but its undelivered cancel message', async () => {
    let answer = { agree: true, remoteOpen: true }
    const d = await holdingDay({ crossCheck: async () => answer })
    await runIbMorning(d.deps, { kind: 'early' })
    d.chats.down = true
    expect((await pause(d)).status).toBe(200)
    d.chats.down = false
    answer = CLOSED
    const partsOf = () => d.f.ib.plans.filter((p) => p.runId === d.runId)
    const before = structuredClone({ logs: logsOf(d, d.runId), told: ofRun(d), parts: partsOf() })
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('market-closed')
    expect({ logs: logsOf(d, d.runId), told: ofRun(d), parts: partsOf() }).toEqual({ ...before, told: before.told + 1 })
    expect(d.sent.at(-1)).toContain('You paused this run')
    // with a marked run beside it the pass goes on, for that run alone
    const other = await addIbRun(d.f, 'SOXL', 'So')
    await mark(d, other)
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
    expect({ logs: logsOf(d, d.runId), told: ofRun(d), parts: partsOf() }).toEqual({ ...before, told: before.told + 1 })
  })
})

describe('a failed ask after a closed answer of today', () => {
  test.each(['error', 'throw'] as const)('(%s) still holds the unmarked runs', async (how) => {
    let failing = false
    const d = await holdingDay({ crossCheck: async () => {
      if (!failing) return CLOSED
      if (how === 'throw') throw new Error('site down')
      return { agree: true, error: 'timeout' }
    } })
    expect(await runIbMorning(d.deps, { kind: 'early' })).toBe('market-closed')
    failing = true
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toBe('market-closed')
    expect([d.f.ib.plans, d.f.ib.logs]).toEqual([[], []])
    expect(d.sent).toHaveLength(1)
    await mark(d)
    expect(await runIbMorning(d.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
  })
})

describe('the pass for one run', () => {
  /** Two runs on TQQQ, both holding, and a price of today that moved like a 2-for-1 split. */
  async function twoOnOneTicker(how: 'stored' | 'fetched') {
    const d = await closedDay(how === 'stored' ? { premarket: 50_000n } : { premarket: null, fetchPriceOfToday: async (_t, day) => priceOfToday(50_000n, day) })
    const other = await addIbRun(d.f, 'TQQQ', 'Tq2')
    await ibFill(d.f, other, 'buy', 10, 100_000n, IB_PREV)
    return { d, other }
  }
  const statusOf = async (d: Day, id: number) => (await d.f.repos.ibRunRepo.get(id))!.status
  const toldOf = (d: Day, id: number) => d.f.notifications.filter((n) => n.runId === id).length

  test.each(['stored', 'fetched'] as const)('a split-like price (%s) pauses every run of the ticker at one run\'s press, each told once', async (how) => {
    const { d, other } = await twoOnOneTicker(how)
    d.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
    expect(await openMarket(d.deps, d.runId)).toBe('no-orders')
    expect([await statusOf(d, d.runId), await statusOf(d, other)]).toEqual(['paused', 'paused'])
    expect([toldOf(d, d.runId), toldOf(d, other)]).toEqual([1, 1])
    expect(d.f.ib.holds.map((h) => h.runId)).toEqual([d.runId, other])
    expect(d.sent).toHaveLength(2)
    expect(d.f.ib.plans).toEqual([])
  })

  /** Two runs whose days were fixed on the owner's 2-for-1 of today, which is then removed: both cancels are owed. */
  async function twoOwed() {
    const d = await holdingDay({ premarket: 50_500n })
    const other = await addIbRun(d.f, 'TQQQ', 'Tq2')
    await ibFill(d.f, other, 'buy', 10, 100_000n, IB_PREV)
    await d.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 })
    for (const s of d.f.priceSplits) s.recordedAtMs ??= nyInstant(IB_TODAY, '04:00') * 1000
    await runIbMorning(d.deps, { kind: 'early' })
    expect(planned(d)).toEqual([d.runId, other])
    expect(await d.f.repos.priceSplitRepo.removeOwner('TQQQ', IB_TODAY)).toBe(true)
    return { d, other }
  }
  const cancelled = (d: Day) => d.f.ib.cancels.map((c) => c.runId)

  test('the owed cancels with a filter are that run\'s alone; without one every run\'s', async () => {
    const one = await twoOwed()
    await cancelDueDays(one.d.after, one.other)
    expect(cancelled(one.d)).toEqual([one.other])
    const all = await twoOwed()
    await cancelDueDays(all.d.after)
    expect(cancelled(all.d)).toEqual([all.d.runId, all.other])
  })

  test('the pass for one run does that run\'s owed cancel only', async () => {
    const { d, other } = await twoOwed()
    await runIbMorning(d.deps, { kind: 'retry', only: other })
    expect(cancelled(d)).toEqual([other])
  })

  test('a run list that cannot be read: failed, and no message for the day', async () => {
    const d = await closedDay()
    d.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
    expect(await runIbMorning(d.deps, { kind: 'retry', only: d.runId })).toMatchObject({ failed: 1 })
    expect(d.sent).toEqual([])
    expect(d.f.notifications).toEqual([])
  })

  test('it sends no ib-unsent-final and asks the provider for its own ticker only', async () => {
    const d = await closedDay({ premarket: null })
    await addIbRun(d.f, 'SOXL', 'So')
    d.at('15:00')
    expect(await openMarket(d.deps, d.runId)).toBe('no-orders')
    expect(d.sent).toHaveLength(1)
    expect(d.preCalls.map(([ticker]) => ticker)).toEqual(['TQQQ'])
    expect(d.fetched).toEqual(['TQQQ', 'TQQQ']) // the jump look's request and the split check's
  })
})

describe('known limits', () => {
  test('known limit: the closed answer is lost with a restart: the next pass asks again, holds on a closed answer and serves every run on a failed ask', async () => {
    const d = await closedDay()
    expect(await runIbMorning(d.deps, { kind: 'early' })).toBe('market-closed')
    /** A new process over the same rows: nothing kept in memory, and the day's check is asked anew. */
    const restarted = (answer: { agree: boolean; remoteOpen?: boolean; error?: string }, asked: string[]) =>
      ({ ...d.deps, repos: { ...d.f.repos }, crossCheck: crossCheckOncePerDay(async (day) => { asked.push(day); return answer }) })

    const asked: string[] = []
    const held = restarted(CLOSED, asked)
    expect(closedAnswer(held.repos)).toBeNull()
    expect(await runIbMorning(held, { kind: 'retry' })).toBe('market-closed')
    expect(asked).toEqual([IB_TODAY])
    expect(d.sent).toEqual([pressable('ib-market-closed'), pressable('ib-market-closed')])
    expect(d.sentExtras.at(-1)).toEqual(keyboard(button(d.runId, 'Tq')))
    expect(d.f.ib.plans).toEqual([])

    const failed = restarted({ agree: true, error: 'timeout' }, asked)
    expect(await runIbMorning(failed, { kind: 'retry' })).toMatchObject({ sent: 1 })
    expect(planned(d)).toEqual([d.runId])
  })
})
