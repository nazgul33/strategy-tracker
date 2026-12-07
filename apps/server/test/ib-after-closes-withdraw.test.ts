import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { makeDailyChangedHook } from '../src/wire/ib-after-closes'
import { A_TICKER } from './ib-assumed-fixture'
import { REACHED, THU, WED, setup, type Setup } from './ib-take-profit-fixture'

const WITHDRAWN_DAY = (date: string) =>
  `Tq (TQQQ): corrected price data no longer shows the take-profit price $52.10 of ${date} reached. The earlier line about it no longer holds: nothing is assumed sold that day. If the order filled, book it on the run's page.`
const HIGH_LINE =
  'Tq (TQQQ): the take-profit price $52.10 was reached in the regular session (the day\'s high was $52.30). 10 shares are assumed sold at $52.10. If it filled otherwise, type the fill on the run\'s page. If it did not fill, use "Edit and book" there once the day\'s close is counted.'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

/** A day-high line told for Wednesday in the evening; the clock then stands at 05:00 on Thursday. */
async function toldInTheEvening() {
  const t = await setup()
  await t.withOrders()
  await t.close(WED, 310_200n, REACHED)
  t.at('17:03')
  expect(await t.step()).toBe(1)
  expect(t.sent).toEqual([HIGH_LINE])
  expect(await t.marked()).toBe(true)
  t.at('05:00', THU)
  return { t, hook: makeDailyChangedHook(t.deps) }
}
const correct = (t: Setup) => t.close(WED, 310_200n, 515_000n) // the high now below the price

describe('a changed daily high takes back a told take-profit of a past day', () => {
  test('a day-high line told for D in the evening, its high corrected below the price at 05:00 on D+1: one withdrawn-day line about D, the mark gone', async () => {
    const { t, hook } = await toldInTheEvening()
    await correct(t)
    hook(A_TICKER, [WED])
    await hook.idle()
    expect(t.sent).toEqual([HIGH_LINE, WITHDRAWN_DAY(WED)])
    expect(t.f.notifications.map((n) => n.text).at(-1)).toBe(WITHDRAWN_DAY(WED))
    expect(await t.marked()).toBe(false)

    // the 06:00 pass stores the same figures (the hook is not called), and a candle run reads the day again
    await correct(t)
    t.at('10:33', THU)
    expect(await t.step()).toBe(0)
    hook(A_TICKER, [WED])
    await hook.idle()
    expect(t.sent).toHaveLength(2)
  })

  test('the same correction on a day the owner settled meanwhile sends nothing', async () => {
    const { t, hook } = await toldInTheEvening()
    await t.mark(WED, 'assumed')
    await correct(t)
    hook(A_TICKER, [WED])
    await hook.idle()
    expect(t.sent).toEqual([HIGH_LINE])
    expect(await t.marked()).toBe(true)
  })

  test('a broadcast that recorded nothing keeps the mark; the next changed write tries again', async () => {
    const { t, hook } = await toldInTheEvening()
    await correct(t)
    const insert = t.f.repos.notificationRepo.insert
    t.f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    hook(A_TICKER, [WED])
    await hook.idle()
    expect(await t.marked()).toBe(true)

    t.f.repos.notificationRepo.insert = insert
    const before = t.sent.length // sent to the chat though not recorded
    hook(A_TICKER, [WED])
    await hook.idle()
    expect(t.sent.slice(before)).toEqual([WITHDRAWN_DAY(WED)])
    expect(await t.marked()).toBe(false)
  })

  test('a run on another ticker, and a failing withdrawal, do not stop the resend step', async () => {
    const { t, hook } = await toldInTheEvening()
    await correct(t)
    hook('OTHR', [WED])
    await hook.idle()
    expect(t.sent).toEqual([HIGH_LINE])
    expect(await t.marked()).toBe(true)

    const has = t.f.repos.ibDayNoticeRepo.has
    t.f.repos.ibDayNoticeRepo.has = async () => { throw new Error('database down') }
    hook(A_TICKER, [WED])
    await hook.idle()
    t.f.repos.ibDayNoticeRepo.has = has
    expect(errors.mock.calls.filter((c) => c[0] === '[ib-after-closes] withdrawal failed:')).toHaveLength(1)
    expect(t.sent).toEqual([HIGH_LINE])
  })

  test('a run list that cannot be read is logged as its own line, and the resend reads it again', async () => {
    const { t, hook } = await toldInTheEvening()
    const list = t.f.repos.ibRunRepo.list
    let first = true
    t.f.repos.ibRunRepo.list = async () => {
      if (first) { first = false; throw new Error('database down') }
      return list()
    }
    hook(A_TICKER, [WED])
    await hook.idle()
    expect(errors.mock.calls.filter((c) => c[0] === '[ib-after-closes] run list failed:')).toEqual([['[ib-after-closes] run list failed:', 'Error: database down']])
    expect(errors.mock.calls.filter((c) => c[0] === '[ib-after-closes] withdrawal failed:')).toEqual([])
    expect(await t.marked()).toBe(true)
  })
})
