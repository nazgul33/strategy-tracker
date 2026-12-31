import { describe, expect, it } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { listIbLog } from './ib-http-fixture'
import { assumedHttp, fillBody, type AssumedHttp } from './ib-assumed-http-fixture'
import { priceAtLastClose } from './ib-day-fixture'
import { insertLogRow } from './ib-plan-fixture'

/** Tuesday 2026-12-08, 10:00 New York. */
const TUE_AM = '2026-12-08T15:00:00Z'

/** Logs the plan through the resend route, which sends it; what was sent is forgotten, so that a test counts its own messages. */
async function saveLog(s: AssumedHttp): Promise<number> {
  const logId = (await s.req('POST', `/api/ib/runs/${s.runId}/resend`)).body.logId
  s.f.sent.length = 0
  s.f.notifications.length = 0
  return logId
}
const entries = (s: AssumedHttp) => listIbLog(s.req, s.runId)
const check = (s: AssumedHttp, logId: number) => s.req('GET', `/api/ib/runs/${s.runId}/log/${logId}/check`)
const planNow = async (s: AssumedHttp) => (await s.req('GET', `/api/ib/runs/${s.runId}`)).body.plan

/** 100 shares held; Monday's orders were sent and its close of $31.02 fills the main buy of 12. Tuesday's plan is then logged. */
async function tuesdayLogged() {
  const s = await assumedHttp(TUE_AM)
  priceAtLastClose(s.f)
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  const plan = await planNow(s)
  const logId = await saveLog(s)
  return { s, plan, logId }
}

describe('the IB daily log with assumed days', () => {
  it('a logged row keeps the assumed days it was computed on', async () => {
    const { s, plan, logId } = await tuesdayLogged()
    expect(plan.assumedDays).toMatchObject([{ date: A_DAY, close: '310200', high: '318000', flag: null, open: true }])
    expect(plan.assumedDays[0].rows.map((r: { kind: string; outcome: string; fillPrice: string | null }) => [r.kind, r.outcome, r.fillPrice])).toEqual([
      ['main', 'filled', '310200'], ['average', 'not-filled', null], ['quarter', 'not-filled', null], ['take-profit', 'uncertain', null],
    ])
    const [entry] = await entries(s)
    expect(entry).toMatchObject({ id: logId, tradeDate: A_NEXT, state: { shares: 112, cycleSeq: 1, notCountedYet: null } })
    expect(entry.state.assumedDays).toEqual(plan.assumedDays.map(({ book: _b, ...d }: { book: unknown }) => d))
    expect(entry.explain).toEqual(plan.explain)
    expect(entry.explain.slice(0, 3).map((x: { code: string }) => x.code)).toEqual(['assumed-day', 'assumed-fill', 'assumed-uncertain'])

    // Monday is then settled with other fills: the row keeps what it was computed on, and the plan of now assumes nothing.
    expect((await s.addFill(fillBody('buy', 5, '31', A_DAY, 'main'))).status).toBe(201)
    expect((await planNow(s)).assumedDays).toEqual([])
    const [later] = await entries(s)
    expect(later.state.assumedDays).toEqual(plan.assumedDays.map(({ book: _b, ...d }: { book: unknown }) => d))
    expect(later.explain).toEqual(plan.explain)
  })

  it('the check of a row answers the assumed days of now for that row\'s day', async () => {
    const { s, plan, logId } = await tuesdayLogged()
    const same = await check(s, logId)
    expect(same.body).toMatchObject({ same: true, fields: [], ordersChanged: false, now: { notCountedYet: null } })
    expect(same.body.now.assumedDays).toEqual(plan.assumedDays)
    expect(same.body.now.explain).toEqual(plan.explain)

    // On Wednesday Tuesday is assumed too; it is not a day Tuesday's plan stands on.
    await s.sent(A_NEXT, DAY_ORDERS)
    await s.close(A_NEXT, 310_200n, 318_000n)
    s.setNow('2026-12-09T15:00:00Z')
    expect((await planNow(s)).assumedDays.map((d: { date: string }) => d.date)).toEqual([A_DAY, A_NEXT])
    const next = await check(s, logId)
    expect(next.body).toMatchObject({ same: true, now: { date: A_NEXT, notCountedYet: null } })
    expect(next.body.now.assumedDays).toEqual(plan.assumedDays)
  })

  it('a resend explains the assumed day and carries the "Filled as assumed" button', async () => {
    const { s } = await tuesdayLogged()
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})
    expect(res.body).toMatchObject({ sent: true })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text.split('\n').slice(1, 6)).toEqual([
      '2026-12-07: the fills are not booked. Assumed from the close $31.02:',
      '  filled      Buy LOC 12 @ $31.40 (main row) → 12 @ $31.02',
      '  uncertain   Sell limit 75 @ $36.20 (take-profit): the stored prices do not show it reached while the order was live. If it filled, book it as a take-profit fill.',
      '  not filled  2 other orders',
      'These orders build on this. Settle it with the button, on the run page, or by booking the fills.',
    ])
    expect(s.f.sent[0]!.extra).toEqual({ reply_markup: { inline_keyboard: [[{ text: 'Filled as assumed', callback_data: `ib:f:${s.runId}:${A_DAY}` }]] } })
  })

  it('a resend that changes the orders sent earlier today says it replaces them; the first and an unchanged one do not', async () => {
    const { s } = await tuesdayLogged()
    // With the day's reference price stored the orders are final, which is what counts as sent.
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 310_200n, source: 'premarket' })
    const REPLACE = 'These replace the orders sent earlier today.'
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    expect(s.f.sent.map((m) => m.text.includes(REPLACE))).toEqual([false, false])
    // Monday is then settled with other fills: the orders of Tuesday differ from the ones sent.
    expect((await s.addFill(fillBody('buy', 5, '31', A_DAY, 'main'))).status).toBe(201)
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    expect(s.f.sent).toHaveLength(3)
    expect(s.f.sent[2]!.text.split('\n').slice(0, 2)).toEqual([expect.stringContaining('Infinite Buying orders for 2026-12-08'), REPLACE])
    // Sent again as it stands, the orders replace nothing.
    expect((await s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})).body.sent).toBe(true)
    expect(s.f.sent[3]!.text).not.toContain(REPLACE)
  })

  it('a row logged without the assumed days is listed and checked as before', async () => {
    const { s } = await tuesdayLogged()
    const old = await insertLogRow(s.f.repos, {
      runId: s.runId, tradeDate: A_NEXT, kind: 'morning', stateJson: '{"kind":"second-half","cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: IB_ENGINE_VERSION,
    })
    const [entry] = await entries(s)
    expect(entry).toMatchObject({ id: old, state: { kind: 'second-half', cycleSeq: 1 }, checkable: true })
    expect(entry.state).not.toHaveProperty('assumedDays')
    const res = await check(s, old)
    expect(res.status).toBe(200)
    expect(res.body.now.assumedDays).toHaveLength(1)
  })
})
