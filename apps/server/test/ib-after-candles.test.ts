import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { A_START, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { REACHED, TP_PRICE, TUE, WED, secondRun, setup } from './ib-after-candles-fixture'
import { insertLogRow } from './ib-plan-fixture'

const REPLACES = 'These replace the orders sent earlier today.'

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let infos: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  infos = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); infos.mockRestore() })
const logged = () => errors.mock.calls.filter((c) => String(c[0]).startsWith('[ib-after-candles]'))

describe('the orders after a past day gains candles', () => {
  test('a take-profit that was uncertain and now shows reached moves today\'s orders: they are sent again once, saying they replace the earlier ones', async () => {
    const t = await setup()
    await t.sendMorning()
    expect(await t.step()).toBe(0) // the candles did not arrive yet: the orders are the same
    t.candle(TUE, '17:30', 'post', REACHED)

    expect(await t.step()).toBe(1)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED], ['resend', WED]])
    expect(t.messages).toHaveLength(1)
    expect(t.messages[0]!.chatId).toBe('c1')
    expect(t.messages[0]!.text).toContain(`Infinite Buying orders for ${WED}`)
    expect(t.messages[0]!.text).toContain(REPLACES)
    expect(t.messages[0]!.text).toContain(`$${Number(TP_PRICE) / 10_000}`) // the assumed sale is explained
    expect(t.f.notifications.filter((n) => n.runId === t.runId)).toHaveLength(1)

    // the same dates again: the orders are the sent ones now
    expect(await t.step()).toBe(0)
    expect(t.rows()).toHaveLength(3)
    expect(t.messages).toHaveLength(1)
  })

  test('a gained day that changes nothing sends nothing', async () => {
    const t = await setup()
    await t.sendMorning()
    t.candle(TUE, '17:30', 'post', TP_PRICE - 1n)
    expect(await t.step()).toBe(0)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(t.messages).toEqual([])
  })

  test('a run whose orders were not sent today is sent nothing, at 10:33 and at 05:03, before the passes have served it', async () => {
    const t = await setup()
    t.candle(TUE, '17:30', 'post', REACHED)
    expect(await t.step()).toBe(0)
    t.at('05:03')
    expect(await t.step()).toBe(0)
    expect(t.rows()).toEqual([['morning', TUE]])
    expect(t.messages).toEqual([])
    expect(t.f.notifications).toEqual([])
  })

  test('after 16:00 the order day is tomorrow, for which nothing was sent: nothing is sent', async () => {
    const t = await setup()
    await t.sendMorning()
    t.candle(TUE, '17:30', 'post', REACHED)
    t.at('16:33')
    expect(await t.step()).toBe(0)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(t.messages).toEqual([])
  })

  test('a run blocked by a split the calendar expects is sent nothing, with no orders sent that day and with some', async () => {
    const t = await setup()
    t.f.cal.seed([{ ticker: A_TICKER, effectiveOn: WED }])
    t.candle(TUE, '17:30', 'post', REACHED)
    expect(await t.step()).toBe(0)
    expect(t.rows()).toEqual([['morning', TUE]])
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    expect(await t.step()).toBe(0)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(t.messages).toEqual([])
    expect(t.f.notifications).toEqual([])
  })

  test('a provisional plan (no reference price stored for the day) is sent nothing, even with orders sent for the day', async () => {
    const t = await setup({ ref: false })
    await t.sentAt(WED, '04:30', [])
    t.candle(TUE, '17:30', 'post', REACHED)
    expect(await t.step()).toBe(0)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED]])
    expect(t.messages).toEqual([])
  })

  test('a paused run and a closed run are left alone', async () => {
    for (const status of ['paused', 'closed'] as const) {
      const t = await setup()
      await t.sendMorning()
      t.candle(TUE, '17:30', 'post', REACHED)
      await t.f.repos.ibRunRepo.updateStatus(t.runId, status, null)
      expect(await t.step()).toBe(0)
      expect(t.rows()).toEqual([['morning', TUE], ['morning', WED]])
      expect(t.messages).toEqual([])
    }
  })

  test('only the runs on a ticker that gained a day are served, each once', async () => {
    const t = await setup()
    await t.sendMorning()
    t.candle(TUE, '17:30', 'post', REACHED)
    expect(await t.step({ OTHR: [TUE] })).toBe(0)
    expect(await t.step({ [A_TICKER]: [] })).toBe(0)
    expect(await t.step({})).toBe(0)
    expect(t.rows()).toHaveLength(2)
    expect(await t.step({ [A_TICKER.toLowerCase()]: [TUE, TUE] })).toBe(1)
    expect(t.rows()).toHaveLength(3)
  })

  test('with nothing gained no run is read', async () => {
    const t = await setup()
    const list = spyOn(t.f.repos.ibRunRepo, 'list')
    expect(await t.step({})).toBe(0)
    expect(list).not.toHaveBeenCalled()
  })

  test('a run that fails is logged and the others go on; a failing run list is logged and nothing is thrown', async () => {
    const t = await setup()
    await t.sendMorning()
    t.candle(TUE, '17:30', 'post', REACHED)
    // a second run on the ticker, served first, that cannot be read
    const broken = await secondRun(t.f)
    const listSent = t.f.repos.ibDayLogRepo.listSent.bind(t.f.repos.ibDayLogRepo)
    t.f.repos.ibDayLogRepo.listSent = async (runId, from) => {
      if (runId === broken) throw new Error('database down')
      return listSent(runId, from)
    }
    expect(await t.step()).toBe(1)
    expect(t.rows()).toEqual([['morning', TUE], ['morning', WED], ['resend', WED]])
    expect(logged()).toEqual([['[ib-after-candles] run failed:', { runId: broken }, 'Error: database down']])

    t.f.repos.ibRunRepo.list = async () => { throw new Error('list down') }
    expect(await t.step()).toBe(0)
    expect(logged().at(-1)).toEqual(['[ib-after-candles] step failed:', 'Error: list down'])
  })

  test('a step that is no longer current stops before the next run', async () => {
    const t = await setup()
    await t.sendMorning()
    // a second run on the ticker, with the same books and the same orders sent
    const second = await secondRun(t.f)
    await candlesKit(t.f, second, A_TICKER).fill('buy', 100, 315_000n, A_START)
    for (const { id: _id, createdAt, ...row } of t.f.ib.logs.filter((r) => r.runId === t.runId)) {
      const id = await insertLogRow(t.f.repos, { ...row, runId: second })
      t.f.ib.logs.find((r) => r.id === id)!.createdAt = createdAt
    }
    t.candle(TUE, '17:30', 'post', REACHED)
    const resent = (id: number) => t.f.ib.logs.filter((r) => r.runId === id && r.kind === 'resend').length

    let checks = 0
    expect(await t.step(undefined, () => checks++ < 1)).toBe(1)
    expect([resent(t.runId), resent(second)]).toEqual([1, 0])
    expect(t.messages).toHaveLength(1)
    expect(infos.mock.calls).toEqual([['[ib-after-candles] the job run was taken over, no more runs are served']])

    // current again: the run left over is served, the first one's orders are the sent ones now
    expect(await t.step()).toBe(1)
    expect([resent(t.runId), resent(second)]).toEqual([1, 1])
    expect(t.messages).toHaveLength(2)
  })
})
