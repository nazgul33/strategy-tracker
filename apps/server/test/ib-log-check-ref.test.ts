import { describe, test, expect, spyOn } from 'bun:test'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { nyNowOf } from '../src/domain/ib/order-day'
import { orderDayPlan } from '../src/domain/ib/day-change'
import { logRow } from '../src/domain/ib/day-log'
import { IB_TODAY } from './ib-day-fixture'
import { ibSetup, newIbRun, seedClose } from './ib-http-fixture'
import { premarketSetup, sentOnLastClose } from './ib-premarket-fixture'
import { fixSent } from './ib-plan-fixture'

type Setup = Awaited<ReturnType<typeof premarketSetup>>

async function check(s: Pick<Setup, 'f' | 'runId'>, row: IbDayLogRow) {
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  return checkLog(row, await loadIbParts(run, s.f.repos, IB_TODAY))
}

describe('the log check judges a row by the reference it was sent with', () => {
  test('a row sent on the last close and a resend row on the stored price both check same', async () => {
    const s = await premarketSetup()
    await sentOnLastClose(s, s.runId)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    s.at('05:00')
    const { cycle, plan } = await orderDayPlan((await s.f.repos.ibRunRepo.get(s.runId))!, { repos: s.f.repos, now: nyNowOf(s.deps) })
    await s.f.repos.ibDayLogRepo.insert(logRow('resend', s.runId, cycle.seq, plan))
    expect(s.kinds()).toEqual(['morning', 'resend'])
    expect(s.f.ib.refs).toHaveLength(1)
    const [morning, resend] = s.f.ib.logs
    const first = await check(s, morning!)
    expect(first).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(first.now.provisional).toBe(true)
    const second = await check(s, resend!)
    expect(second).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(second.now).toMatchObject({ provisional: false, ref: { price: 101_000n, source: 'premarket' } })
  })

  test('a row whose logged reference is 0 checks without throwing, as a plan on the last close', async () => {
    const s = await premarketSetup()
    await sentOnLastClose(s, s.runId)
    const row = s.f.ib.logs[0]!
    const state = JSON.parse(row.stateJson)
    const zero = { ...row, stateJson: JSON.stringify({ ...state, ref: { price: '0', source: 'premarket' } }) }
    const res = await check(s, zero)
    expect(res.now).toMatchObject({ provisional: true, ref: { source: 'provisional-close' } })
    expect(res.fields.map((x) => x.field)).toEqual(['ref.price'])
  })

  test('a skipped row with no price of today checks as the same', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    const row = s.f.ib.logs[0]!
    expect(row.kind).toBe('skipped')
    expect(JSON.parse(row.stateJson)).toMatchObject({ blocked: 'no-price', ref: null })
    const res = await check(s, row)
    expect(res).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(res.now).toMatchObject({ blocked: 'no-price', orders: [] })
    expect(row.ordersJson).toBe('[]')
  })

  test('GET /log/:id/check reads no reference row', async () => {
    const s = await ibSetup('2026-12-03T15:00:00Z')
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-02', 100_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-12-03', price: 101_000n, source: 'premarket' })
    const { logId } = await fixSent(s.f.repos, id, '2026-12-03', '10:00')
    const spy = spyOn(s.f.repos.ibRefPriceRepo, 'get')
    try {
      expect((await s.req('GET', `/api/ib/runs/${id}/log/${logId}/check`)).status).toBe(200)
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
