import { describe, test, expect, spyOn } from 'bun:test'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { nyNowOf } from '../src/domain/ib/order-day'
import { logIbPlan } from '../src/domain/ib/resend'
import { IB_TODAY } from './ib-day-fixture'
import { ibSetup, newIbRun, seedClose } from './ib-http-fixture'
import { premarketSetup } from './ib-premarket-fixture'

type Setup = Awaited<ReturnType<typeof premarketSetup>>

async function check(s: Pick<Setup, 'f' | 'runId'>, row: IbDayLogRow) {
  const run = (await s.f.repos.ibRunRepo.get(s.runId))!
  return checkLog(row, await loadIbParts(run, s.f.repos, IB_TODAY))
}

describe('the log check judges a row by the reference it was sent with', () => {
  test('the provisional morning row and a resend row on the stored price both check same', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    s.price.value = 101_000n
    await s.pass('05:00')
    const read = await logIbPlan((await s.f.repos.ibRunRepo.get(s.runId))!, 'en', { repos: s.f.repos, now: nyNowOf(s.deps) })
    if (read !== 'blocked') read.turn.done()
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

  test('a row whose logged reference is 0 checks without throwing, as a provisional plan', async () => {
    const s = await premarketSetup()
    await s.pass('04:30')
    const row = s.f.ib.logs[0]!
    const state = JSON.parse(row.stateJson)
    const zero = { ...row, stateJson: JSON.stringify({ ...state, ref: { price: '0', source: 'premarket' } }) }
    const res = await check(s, zero)
    expect(res.now).toMatchObject({ provisional: true, ref: { source: 'provisional-close' } })
    expect(res.fields.map((x) => x.field)).toEqual(['ref.price'])
  })

  test('GET /log/:id/check reads no reference row', async () => {
    const s = await ibSetup('2026-12-03T15:00:00Z')
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-02', 100_000n)
    const logId = (await s.req('POST', `/api/ib/runs/${id}/resend`)).body.logId
    const spy = spyOn(s.f.repos.ibRefPriceRepo, 'get')
    try {
      expect((await s.req('GET', `/api/ib/runs/${id}/log/${logId}/check`)).status).toBe(200)
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
