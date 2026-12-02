import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { nyNowOf } from '../src/domain/ib/order-day'
import { unsettledWithSent } from '../src/domain/ib/resend'
import { A_TICKER, DAY_ORDERS, order } from './ib-assumed-fixture'
import { REACHED, TP_PRICE, TUE, WED, setup, type Setup } from './ib-after-candles-fixture'

// The message says that new price data for an earlier day moved the cycle's end: it is told only when a gained day carries the sale.
const SELL_ALL = [order('sell', 'limit', 'take-profit', TP_PRICE, 100)]
const MON = '2026-12-07'

const unsettled = async (t: Setup) => (await unsettledWithSent((await t.f.repos.ibRunRepo.get(t.runId))!, { repos: t.f.repos, now: nyNowOf(t.deps) })) !== null
const marked = (t: Setup) => t.f.repos.ibDayNoticeRepo.has(t.runId, WED, 'settle-waiting')

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

describe('the waiting message is told only when a gained day caused the wait', () => {
  test('a wait that rests on an unanswered recorded split is not told, whatever day gained candles that changed nothing', async () => {
    const t = await setup({ tuesday: [order('buy', 'loc', 'main', 100_000n, 1)] }) // nothing fills on Tuesday
    await t.fill('sell', 99, 350_000n, '2026-12-02') // one share is left
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    // a reverse split recorded for today that nobody answered takes the last share: the cycle looks ended
    await t.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: WED, numerator: 1, denominator: 2 }, [], null)
    t.candle(TUE, '17:30', 'post', TP_PRICE - 1n) // reaches nothing
    expect(await unsettled(t)).toBe(true)
    expect(await t.step()).toBe(0)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
  })

  test('a wait that an assumed day outside the gained dates caused is not told', async () => {
    const t = await setup({ tuesday: SELL_ALL })
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    t.candle(TUE, '17:30', 'post', REACHED)
    expect(await unsettled(t)).toBe(true)
    expect(await t.step({ [A_TICKER]: [MON] })).toBe(0)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
    // the same wait with its day gained is told
    expect(await t.step({ [A_TICKER]: [MON, TUE] })).toBe(1)
    expect(await marked(t)).toBe(true)
  })

  test('a gained day whose sale is seen only in the day\'s high, not in a candle, is not told', async () => {
    const t = await setup({ tuesday: SELL_ALL })
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    await t.close(TUE, 310_200n, REACHED)
    expect(await unsettled(t)).toBe(true)
    expect(await t.step()).toBe(0)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
  })

  test('a day that gained a candle showing the sale of the whole holding is told once', async () => {
    const t = await setup({ tuesday: SELL_ALL })
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    t.candle(TUE, '17:30', 'post', REACHED)
    expect(await t.step()).toBe(1)
    expect(t.messages).toHaveLength(1)
    expect(await t.step()).toBe(0)
    expect(t.messages).toHaveLength(1)
  })

  test('a job run taken over while it served a run does not tell: the check is made again right before the message', async () => {
    const t = await setup({ tuesday: SELL_ALL })
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    t.candle(TUE, '17:30', 'post', REACHED)
    let checks = 0
    expect(await t.step(undefined, () => checks++ < 1)).toBe(0) // current before the run, no longer before the message
    expect(checks).toBe(2)
    expect(t.messages).toEqual([])
    expect(await marked(t)).toBe(false)
    expect(await t.step()).toBe(1)
  })
})
