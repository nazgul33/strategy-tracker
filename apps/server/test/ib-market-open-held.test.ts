// "The market is open": the other first orders the closed answer holds, and the run page's marketClosed.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { closedAnswer, noteClosedAnswer } from '../src/domain/ib/closed-answer'
import { loadIbDetail } from '../src/domain/ib/runs'
import { runIbMorning } from '../src/pipeline/ib-day'
import { afterWrite } from '../src/wire/ib-after-write'
import { IB_TODAY, priceOfToday, silence } from './ib-day-fixture'
import { fixedDay, holdingDay } from './ib-plan-fixture'

const CLOSED = { agree: false, remoteOpen: false }
const OPEN = { agree: true, remoteOpen: true }
const closedDay = (o: Parameters<typeof holdingDay>[0] = {}) => holdingDay({ crossCheck: async () => CLOSED, ...o })
type Day = Awaited<ReturnType<typeof holdingDay>>

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const mark = (d: Day, runId = d.runId) => d.f.repos.ibDayNoticeRepo.put(runId, IB_TODAY, 'market-open')
const planned = (d: Day) => [...new Set(d.f.ib.plans.map((p) => p.runId))]
const logKinds = (d: Day) => d.f.ib.logs.map((l) => l.kind)
const stored = (d: Day) => structuredClone({ plans: d.f.ib.plans, logs: d.f.ib.logs, holds: d.f.ib.holds, sent: d.sent, marked: d.f.notifications })

describe('the other first orders of such a day', () => {
  /** The day skipped `no-price` in the early pass, a price stored since, and the outside calendar's "closed". */
  async function skippedThenClosed() {
    const d = await holdingDay({ premarket: null })
    await runIbMorning(d.deps, { kind: 'early' })
    expect(logKinds(d)).toEqual(['skipped'])
    await d.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    noteClosedAnswer(d.f.repos, IB_TODAY)
    return d
  }

  test('an unmarked run gets no first orders from a settle on such a day', async () => {
    const d = await skippedThenClosed()
    const before = stored(d)
    expect(await afterWrite(d.run, d.after, 'a settle')).toBeNull()
    expect(stored(d)).toEqual(before)
  })

  test('a marked run gets them', async () => {
    const d = await skippedThenClosed()
    await mark(d)
    expect(await afterWrite(d.run, d.after, 'a settle')).toBe('sent')
    expect(planned(d)).toEqual([d.runId])
  })

  test('a closed answer of another day holds nothing', async () => {
    const d = await skippedThenClosed()
    noteClosedAnswer(d.f.repos, '2026-12-07')
    expect(await afterWrite(d.run, d.after, 'a settle')).toBe('sent')
  })

  test('a closed answer that arrives while the write is fetching the price holds the run', async () => {
    const d = await holdingDay({ premarket: null })
    await runIbMorning(d.deps, { kind: 'early' })
    d.after.fetchPriceOfToday = async (_t, day) => {
      noteClosedAnswer(d.f.repos, IB_TODAY)
      return priceOfToday(101_000n, day)
    }
    expect(await afterWrite(d.run, d.after, 'a settle')).toBeNull()
    expect(d.f.ib.plans).toEqual([])
  })
})

describe('the run page\'s marketClosed', () => {
  const closedOf = async (d: Day) => (await loadIbDetail((await d.f.repos.ibRunRepo.get(d.runId))!, d.view)).marketClosed

  test('the detail says marketClosed until the mark is there', async () => {
    const d = await closedDay()
    await runIbMorning(d.deps, { kind: 'early' })
    expect(await closedOf(d)).toBe(true)
    await mark(d)
    expect(await closedOf(d)).toBe(false)
  })

  test('true until the day\'s close, false once the order day has moved on', async () => {
    const d = await closedDay()
    await runIbMorning(d.deps, { kind: 'early' })
    d.at('11:00')
    expect(await closedOf(d)).toBe(true)
    d.at('16:05')
    expect(await closedOf(d)).toBe(false)
  })

  test('false with no closed answer of today, for a paused run, with the close part fixed and for a cancelled day', async () => {
    const none = await closedDay()
    expect(await closedOf(none)).toBe(false)
    noteClosedAnswer(none.f.repos, '2026-12-07')
    expect(await closedOf(none)).toBe(false)
    const paused = await closedDay()
    await runIbMorning(paused.deps, { kind: 'early' })
    await paused.f.repos.ibRunRepo.updateStatus(paused.runId, 'paused', null)
    expect(await closedOf(paused)).toBe(false)
    const out = await fixedDay()
    noteClosedAnswer(out.f.repos, IB_TODAY)
    expect(await closedOf(out)).toBe(false)
    const cancelled = await closedDay()
    await runIbMorning(cancelled.deps, { kind: 'early' })
    cancelled.f.ib.cancels.push({ runId: cancelled.runId, tradeDate: IB_TODAY, by: { cause: 'pause' } })
    expect(await closedOf(cancelled)).toBe(false)
  })

  test('an open answer later in the day clears it, a failed ask does not', async () => {
    let answer: { agree: boolean; remoteOpen?: boolean; error?: string } = { agree: true, error: 'timeout' }
    const d = await holdingDay({ crossCheck: async () => answer })
    noteClosedAnswer(d.f.repos, IB_TODAY)
    await runIbMorning(d.deps, { kind: 'retry' })
    expect(closedAnswer(d.f.repos)).toBe(IB_TODAY)
    answer = OPEN
    d.f.ib.plans.length = 0
    d.f.ib.logs.length = 0
    await runIbMorning(d.deps, { kind: 'early' })
    expect(closedAnswer(d.f.repos)).toBeNull()
  })
})
