import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { nyNowOf } from '../src/domain/ib/order-day'
import { loadIbDetail } from '../src/domain/ib/runs'
import type { TodayAnswer } from '../src/domain/today-answer'
import { IB_TODAY, silence } from './ib-day-fixture'
import { slotsFrom } from './ib-split-pass-fixture'
import { NOT_SENT, secondSetup, type SecondSetup } from './ib-second-list-fixture'

const NEXT = '2026-12-09'

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const TAKE_PROFIT = { side: 'sell' as const, shares: 5, price: 115_000n }

const book = (s: SecondSetup, price: bigint = TAKE_PROFIT.price) => s.f.repos.ibFillRepo.insert({
  runId: s.runId, ...TAKE_PROFIT, price, fee: 0, filledOn: IB_TODAY, source: 'manual', orderKind: 'take-profit', orderPrice: null,
})
const wait = (s: SecondSetup) => s.f.repos.ibPendingRepo.insertMany([{
  runId: s.runId, captureId: 1, ...TAKE_PROFIT, fee: null, filledOn: IB_TODAY, dateRead: true, dupPrice: null, orderPrice: null,
}])

const FILLS: [string, (s: SecondSetup) => Promise<unknown>, boolean][] = [['booked', book, false], ['waiting in Pending', wait, true]]

/** The answer after the Resume with figures, or after "no split"; the split is the one recorded at 10:45. */
const ANSWERS = [
  ['after figures', async (s: SecondSetup): Promise<TodayAnswer> => {
    const res = await s.resume()
    if (res.kind !== 'resumed') throw new Error(res.kind)
    return res.today
  }, { numerator: 2, denominator: 1 }],
  ['after "no split"', async (s: SecondSetup): Promise<TodayAnswer> => {
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })
    const { fills, voided, ...rest } = res.body.today
    const big = (o: any) => ({ ...o, price: o.price === null ? null : BigInt(o.price) })
    return { ...rest, fills: fills.map(big), voided: voided.map(big) }
  }, { numerator: null, denominator: null }],
] as const

describe.each(ANSWERS)('an old take-profit of today, %s', (_name, answer, ratio) => {
  test.each(FILLS)('%s: no new list; the reply names the fill, the voided orders and the ratio', async (_how, fill, waiting) => {
    const s = await secondSetup()
    await s.voided()
    await fill(s)
    const today = await answer(s)
    expect(today).toMatchObject({ kind: 'fill', fills: [{ ...TAKE_PROFIT, waiting }], ...ratio })
    const { voided } = today as Extract<TodayAnswer, { kind: 'fill' }>
    const takeProfit = voided.find((o) => o.type === 'limit')!
    expect(takeProfit.price).toBe(115_000n)
    expect(voided.length).toBeGreaterThan(1)
    expect(takeProfit.then).toEqual(ratio.numerator === null ? null : { shares: takeProfit.shares * 2, price: 57_500n })
    for (const hhmm of slotsFrom('11:30')) await s.slot(hhmm)
    expect(s.newLists()).toEqual([])
    expect(s.sent.filter((text) => text.includes(NOT_SENT) || text.includes('were not sent'))).toEqual([])
    expect((await s.mark())?.by.cause).toBe('split')
  })
})

describe('the fill rule', () => {
  test('the next morning counts the fill', async () => {
    const s = await secondSetup()
    await s.voided()
    await book(s)
    await s.resume()
    s.deps.today = () => NEXT
    const detail = await loadIbDetail(await s.run(), { repos: s.f.repos, now: { today: NEXT, time: '04:30', at: nyNowOf(s.deps).at + 86_400 } })
    // 10 shares split 2 for 1, less the 5 sold.
    expect(detail.books.shares).toBe(15)
  })

  test('booked after the new list went out: counted once, and it stands for the new take-profit', async () => {
    const s = await secondSetup()
    await s.voided()
    await s.resume()
    await book(s, 57_500n)
    s.deps.today = () => NEXT
    const detail = await loadIbDetail(await s.run(), { repos: s.f.repos, now: { today: NEXT, time: '04:30', at: nyNowOf(s.deps).at + 86_400 } })
    expect(detail.books.shares).toBe(15)
    expect(detail.plan.assumedDays.flatMap((d) => d.rows.filter((r) => r.type === 'limit'))).toEqual([])
    expect(s.newLists()).toHaveLength(1)
  })

  test('a split recorded before the voided list was planned gives no figures: the list is in the new terms already', async () => {
    const s = await secondSetup()
    await s.voided()
    await s.resume()
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    await book(s, 57_500n)
    s.at('12:00')
    const res = await s.resume()
    expect(res).toMatchObject({ kind: 'resumed', today: { kind: 'fill', numerator: null, denominator: null } })
    const { voided } = (res as { today: Extract<TodayAnswer, { kind: 'fill' }> }).today
    expect(voided.every((o) => o.then === null)).toBe(true)
  })
})
