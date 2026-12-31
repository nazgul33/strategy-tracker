import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { addDays } from '@st/calendar'
import { t as tr } from '@st/telegram/i18n'
import { nyNowOf } from '../src/domain/ib/order-day'
import { orderDayPlan } from '../src/domain/ib/day-change'
import { sentAgainst } from '../src/domain/ib/view'
import * as afterCandles from '../src/wire/ib-after-candles'
import { makeDailyChangedHook } from '../src/wire/ib-after-closes'
import { A_START, A_TICKER, order } from './ib-assumed-fixture'
import { REACHED, TP_PRICE, TUE, WED, setup } from './ib-after-candles-fixture'
import { deferred } from './deferred'

// Tuesday's close moves from 31.02 to 31.50: above the main buy's 31.40, so that LOC no longer fills and Wednesday's orders change.
const ABOVE_MAIN = 315_000n
const SELL_ALL = [order('sell', 'limit', 'take-profit', TP_PRICE, 100)]
const WED_ORDERS = [order('buy', 'loc', 'main', 310_000n, 12)]

async function hooked(o: Parameters<typeof setup>[0] = {}) {
  const x = await setup(o)
  const hook = makeDailyChangedHook(x.deps)
  const sentOf = async () => {
    const read = await orderDayPlan((await x.f.repos.ibRunRepo.get(x.runId))!, { repos: x.f.repos, now: nyNowOf(x.deps) })
    return sentAgainst(read.parts, read.plan)
  }
  return { ...x, hook, sentOf }
}

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
beforeEach(() => { errors = spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => errors.mockRestore())

describe('a changed daily close sends the changed orders of an unsettled day', () => {
  test('a corrected close of an unsettled assumed day stored after the 04:30 send sends the replacement once', async () => {
    const x = await hooked()
    await x.sendMorning()
    expect(await x.sentOf()).toBe('same')
    await x.close(TUE, ABOVE_MAIN, 318_000n)
    expect(await x.sentOf()).toBe('differs')

    x.hook(A_TICKER, [TUE])
    await x.hook.idle()
    expect(x.rows()).toEqual([['morning', TUE], ['morning', WED], ['resend', WED]])
    expect(x.messages).toHaveLength(1)
    expect(x.messages[0]!.text).toContain(`Infinite Buying orders for ${WED}`)
    expect(x.messages[0]!.text).toContain(tr('ib-orders-replace', 'en'))
    expect(await x.sentOf()).toBe('same')

    x.hook(A_TICKER, [TUE])
    await x.hook.idle()
    expect(x.rows()).toHaveLength(3)
    expect(x.messages).toHaveLength(1)
  })

  test('a corrected close of a day settled by a mark, or by a typed LOC fill, sends nothing', async () => {
    for (const settle of [
      (x: Awaited<ReturnType<typeof hooked>>) => x.mark(TUE),
      (x: Awaited<ReturnType<typeof hooked>>) => x.fill('buy', 12, 310_200n, TUE, 'main'),
    ]) {
      const x = await hooked()
      await settle(x)
      await x.sendMorning()
      const pending = spyOn(x.f.repos.priceSplitPendingRepo, 'list')
      await x.close(TUE, ABOVE_MAIN, 318_000n)
      x.hook(A_TICKER, [TUE])
      await x.hook.idle()
      expect(pending).not.toHaveBeenCalled() // the run was skipped before any send was read
      expect(x.rows()).toEqual([['morning', TUE], ['morning', WED]])
      expect(x.messages).toEqual([])
    }
  })

  test('a booked take-profit fill leaves the day assumed: its LOC buy flips with the new close and resends; the booked fill is untouched', async () => {
    const x = await hooked()
    await x.fill('sell', 75, 362_000n, TUE, 'take-profit')
    await x.sendMorning()
    const booked = await x.f.repos.ibFillRepo.listForRun(x.runId)
    await x.close(TUE, ABOVE_MAIN, 318_000n)

    x.hook(A_TICKER, [TUE])
    await x.hook.idle()
    expect(x.rows()).toEqual([['morning', TUE], ['morning', WED], ['resend', WED]])
    expect(x.messages).toHaveLength(1)
    expect(x.messages[0]!.text).toContain(tr('ib-orders-replace', 'en'))
    expect(await x.f.repos.ibFillRepo.listForRun(x.runId)).toEqual(booked)
    expect(await x.sentOf()).toBe('same')
  })

  test('the same figures stored again send nothing', async () => {
    const x = await hooked()
    await x.sendMorning()
    await x.close(TUE, 310_200n, 318_000n)
    x.hook(A_TICKER, [TUE])
    await x.hook.idle()
    expect(x.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(x.messages).toEqual([])
  })

  test('a run is served only when a reported day is one of its sent days from the cycle\'s start, before the order day', async () => {
    const x = await hooked()
    await x.sendMorning()
    await x.close(TUE, ABOVE_MAIN, 318_000n)
    const pending = spyOn(x.f.repos.priceSplitPendingRepo, 'list')
    for (const date of ['2026-12-04', WED, '2026-12-10']) x.hook(A_TICKER, [date])
    x.hook('OTHR', [TUE])
    await x.hook.idle()
    expect(pending).not.toHaveBeenCalled()
    expect(x.rows()).toHaveLength(2)

    x.hook(A_TICKER, ['2026-12-04', TUE])
    await x.hook.idle()
    expect(x.rows()).toHaveLength(3)
  })

  test('a backfill of dates before the cycle\'s start makes no mark query and loads no parts; the dates from the start on are still read', async () => {
    const x = await hooked()
    await x.sendMorning()
    const old = Array.from({ length: 400 }, (_, i) => addDays(A_START, -(i + 1)))
    const marks = spyOn(x.f.repos.ibDayNoticeRepo, 'get')
    const sent = spyOn(x.f.repos.ibDayLogRepo, 'listSent')
    const bars = spyOn(x.f.repos.priceBarRepo, 'barsOn')
    x.hook(A_TICKER, old)
    await x.hook.idle()
    expect([marks.mock.calls.length, sent.mock.calls.length, bars.mock.calls.length]).toEqual([0, 0, 0])
    expect(x.messages).toEqual([])

    await x.close(TUE, ABOVE_MAIN, 318_000n)
    x.hook(A_TICKER, [...old, TUE])
    await x.hook.idle()
    expect(marks.mock.calls.map((c) => c[1])).toEqual([TUE])
    expect(x.rows()).toEqual([['morning', TUE], ['morning', WED], ['resend', WED]])
  })

  test('a close stored by the pass before the run\'s morning row sends nothing', async () => {
    const x = await hooked()
    await x.close(TUE, ABOVE_MAIN, 318_000n)
    x.hook(A_TICKER, [TUE]) // queued, not awaited: the pass goes on and logs its row from the stored close
    await x.sendMorning()
    await x.hook.idle()
    expect(x.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(x.messages).toEqual([])
  })
})

describe('the hook runs its steps one at a time', () => {
  test('two hooks in a row run one after the other', async () => {
    const x = await hooked()
    await x.sendMorning()
    await x.close(TUE, ABOVE_MAIN, 318_000n)
    const { promise: gate, release } = deferred()
    let sends = 0
    x.deps.send = async (chatId, text, extra) => {
      sends++
      await gate
      x.messages.push({ chatId, text, extra })
    }
    const list = spyOn(x.f.repos.ibRunRepo, 'list')
    x.hook(A_TICKER, [TUE])
    x.hook(A_TICKER, [TUE])
    await Bun.sleep(20)
    expect([sends, list.mock.calls.length]).toEqual([1, 1]) // the second step has not started

    release()
    await x.hook.idle()
    expect(list.mock.calls.length).toBe(2)
    expect(x.messages).toHaveLength(1) // the second step found the orders sent
    expect(x.rows()).toHaveLength(3)
  })

  test('a failing step is logged and the next runs', async () => {
    const x = await hooked()
    await x.sendMorning()
    await x.close(TUE, ABOVE_MAIN, 318_000n)
    const resend = spyOn(afterCandles, 'resendAfterCandles').mockRejectedValueOnce(new Error('step down'))
    try {
      x.hook(A_TICKER, [TUE])
      x.hook(A_TICKER, [TUE])
      await x.hook.idle()
    } finally {
      resend.mockRestore()
    }
    expect(errors.mock.calls.filter((c) => c[0] === '[ib-after-closes] step failed:')).toEqual([['[ib-after-closes] step failed:', 'Error: step down']])
    expect(x.rows()).toEqual([['morning', TUE], ['morning', WED], ['resend', WED]])
    expect(x.messages).toHaveLength(1)
  })
})

describe('a changed high', () => {
  test('a change that makes the plan wait on a day-high sale tells settle-waiting once', async () => {
    const x = await hooked({ tuesday: SELL_ALL })
    await x.sentAt(WED, '04:30', WED_ORDERS)
    await x.close(TUE, 310_200n, REACHED) // the high now reaches the sale of the whole holding
    x.hook(A_TICKER, [TUE])
    await x.hook.idle()
    expect(x.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(x.messages).toHaveLength(1)
    expect(x.messages[0]!.text.split('\n')[0]).toContain('an assumed take-profit sold the last shares')
    expect(x.f.notifications.map((n) => [n.runId, n.chatId])).toEqual([[x.runId, 'c1']])
    expect(await x.f.repos.ibDayNoticeRepo.has(x.runId, WED, 'settle-waiting')).toBe(true)

    x.hook(A_TICKER, [TUE])
    await x.hook.idle()
    expect(x.messages).toHaveLength(1)
  })
})
