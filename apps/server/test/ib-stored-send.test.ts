import { describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { createApp } from '../src/http/app'
import { logStoredDay } from '../src/wire/ib-stored-send'
import { json, loginAs, makeDeps } from './http-fakes'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { fixedDay, holdingDay, insertLimitOnly, insertSentDay, stateOfDay } from './ib-plan-fixture'
import { order } from './ib-assumed-fixture'

const TAKE_PROFIT = order('sell', 'limit', 'take-profit', 115_000n, 8)

describe('logStoredDay', () => {
  test('the Resend route stamps its row with the moment of the insert, not the request\'s', async () => {
    const d = await fixedDay()
    const first = Date.parse(`${IB_TODAY}T15:00:00Z`)
    const readings: number[] = []
    let ticking = false
    // A clock that moves 7 seconds a reading once the orders are asked for.
    const now = () => {
      if (!ticking) return new Date(first)
      const ms = first + 7000 * readings.length
      readings.push(ms / 1000)
      return new Date(ms)
    }
    const app = createApp({ ...makeDeps(d.f), now, today: () => IB_TODAY })
    const auth = await loginAs(app)
    ticking = true
    const res = await app.request(`/api/ib/runs/${d.runId}/resend`, { method: 'POST', headers: { ...json, ...auth } })
    expect(res.status).toBe(200)
    const row = (await d.f.repos.ibDayLogRepo.listForDate(d.runId, IB_TODAY)).at(-1)!
    expect(readings.length).toBeGreaterThan(1)
    expect(row.at).toBeGreaterThan(readings[0]!)
    expect(readings).toContain(row.at)
  })

  test('Resend sends the words of the first message again, whatever the books say now', async () => {
    const { f, runId, run, plans, sent } = await fixedDay()
    await ibFill(f, runId, 'buy', 5, 90_000n, IB_PREV)
    const r = await logStoredDay(run, 'en', plans)
    expect(r!.chunks).toEqual([sent[0]!])
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'resend', parts: 'both', ordersJson: f.ib.logs.at(-2)!.ordersJson, delivery: 'pending' })
    expect(f.ib.plans).toHaveLength(2)
  })

  test('Resend with nothing fixed for the order day answers null and writes nothing', async () => {
    const { f, run, plans } = await holdingDay()
    expect(await logStoredDay(run, 'en', plans)).toBeNull()
    expect(f.ib.logs).toEqual([])
  })

  test('Resend on a day with only the limit part sends that part', async () => {
    const { f, run, runId, plans } = await holdingDay()
    await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [TAKE_PROFIT], state: await stateOfDay(run, plans) })
    const r = (await logStoredDay(run, 'en', plans))!
    expect(r.plan.orders.map((o) => o.kind)).toEqual(['take-profit'])
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'resend', parts: 'limit' })
  })

  test('the row is never stamped before the day\'s newest sent row', async () => {
    const { f, run, runId, plans } = await holdingDay()
    const later = plans.clock!() + 600
    await insertSentDay(f.repos, { runId, tradeDate: IB_TODAY, orders: [TAKE_PROFIT], state: await stateOfDay(run, plans), sentAt: later })
    await logStoredDay(run, 'en', plans)
    expect((await f.repos.ibDayLogRepo.listForDate(runId, IB_TODAY)).map((r) => [r.kind, r.at])).toEqual([['morning', later], ['resend', later]])
  })

  test('a day with a cancel mark answers null and writes nothing', async () => {
    const { f, runId, run, plans } = await fixedDay()
    await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'pause' })
    expect(await logStoredDay(run, 'en', plans)).toBeNull()
    expect(f.ib.logs).toHaveLength(1)
  })

  test('a paused run answers null and writes nothing', async () => {
    const { f, runId, run, plans } = await fixedDay()
    await f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    expect(await logStoredDay(run, 'en', plans)).toBeNull()
    expect(f.ib.logs).toHaveLength(1)
  })

  test.each([
    ['orders', { ordersJson: '{not json' }],
    ['state', { stateJson: '{"cycleSeq":1}' }],
    ['cycle', { cycleSeq: 9 }],
  ] as const)('a part whose %s cannot be read answers null and writes nothing', async (_what, over) => {
    const { f, run, plans } = await fixedDay()
    for (const p of f.ib.plans) Object.assign(p, over)
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await logStoredDay(run, 'en', plans)).toBeNull()
      expect(errors.mock.calls).toHaveLength(1)
    } finally {
      errors.mockRestore()
    }
    expect(f.ib.logs).toHaveLength(1)
  })

  test('a day sent on the last close cannot be sent again: null, nothing written, nothing sent', async () => {
    const { f, run, runId, plans, sent } = await holdingDay()
    const state = await stateOfDay(run, plans)
    await insertSentDay(f.repos, {
      runId, tradeDate: IB_TODAY, orders: [TAKE_PROFIT], state: { ...state, ref: { price: '100000', source: 'provisional-close' } },
    })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await logStoredDay(run, 'en', plans)).toBeNull()
      expect(errors.mock.calls).toHaveLength(1)
    } finally {
      errors.mockRestore()
    }
    expect(f.ib.logs).toHaveLength(1)
    expect(sent).toEqual([])
  })

  test('a reverse day entered by T, stored without its threshold, is sent with the standard one', async () => {
    const { f, run, runId, plans } = await holdingDay()
    const { reverseAboveTenths: _, ...state } = await stateOfDay(run, plans)
    await insertSentDay(f.repos, {
      runId, tradeDate: IB_TODAY, orders: [TAKE_PROFIT], state: { ...state, kind: 'reverse', reverseDay: 2, reverseEnteredOn: IB_PREV, reverseReason: 't' },
    })
    const text = (await logStoredDay(run, 'en', plans))!.chunks.join('\n')
    expect(text).toContain(t('ib-why-t', 'en'))
    expect(text).not.toContain('NaN')
  })

  test.each([
    ['blocked plan', { blocked: 'no-price' }],
    ['plan with no last close', { lastClose: null }],
    ['held day', { kind: 'held' }],
    ['ended cycle', { kind: 'cycle-ended' }],
  ])('a state of a %s cannot be sent again: null, one line, nothing written', async (_what, over) => {
    const { f, run, runId, plans } = await holdingDay()
    await insertSentDay(f.repos, { runId, tradeDate: IB_TODAY, orders: [TAKE_PROFIT], state: { ...await stateOfDay(run, plans), ...over } })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await logStoredDay(run, 'en', plans)).toBeNull()
      expect(errors.mock.calls).toHaveLength(1)
    } finally {
      errors.mockRestore()
    }
    expect(f.ib.logs).toHaveLength(1)
  })

  test.each(['telegram', 'web', 'pending', null] as const)('undeliveredOnly answers null when the newest message of the day is delivery %s', async (delivery) => {
    const { f, run, plans } = await fixedDay()
    f.ib.logs[0]!.delivery = delivery
    expect(await logStoredDay(run, 'en', plans, { undeliveredOnly: true })).toBeNull()
    expect(f.ib.logs).toHaveLength(1)
  })
})
