import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { loadIbParts, type IbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import { utcStampDate } from '../src/db/utc-stamp'
import { IB_TODAY, silence } from './ib-day-fixture'
import { secondSetup, type SecondSetup } from './ib-second-list-fixture'

const NEXT = '2026-12-09'
const SAME = { same: true, fields: [], ordersChanged: false }

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const partsOn = async (s: SecondSetup, day: string) => loadIbParts(await s.run(), s.f.repos, day)
/** The day's two `morning` rows: the first list's and the second's. */
const lists = (s: SecondSetup) => s.f.ib.logs.filter((l) => l.kind === 'morning')
const checked = (row: SecondSetup['f']['ib']['logs'][number], parts: IbParts) => {
  const { same, fields, ordersChanged } = checkLog(row, parts)
  return { same, fields, ordersChanged }
}

describe('checkLog on the first list of a day that got a second one', () => {
  test('after "no split" both lists read as right, on the day and the next trading day', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    await s.split()
    await s.slot('10:45')
    s.at('11:00')
    await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })
    expect(lists(s)).toHaveLength(2)
    for (const day of [IB_TODAY, NEXT]) {
      const parts = await partsOn(s, day)
      expect(lists(s).map((row) => checked(row, parts))).toEqual([SAME, SAME])
    }
  })

  test('after a split that changed the orders the first list is stale and the second reads as right', async () => {
    const s = await secondSetup()
    await s.voided()
    await s.resume()
    const parts = await partsOn(s, NEXT)
    const [first, second] = lists(s).map((row) => checked(row, parts))
    expect(first).toMatchObject({ same: false, ordersChanged: true })
    expect(first!.fields.map((f) => f.field)).not.toContain('kind')
    expect(second).toEqual(SAME)
  })

  test('a hold from the day was put after the first list only: a row written before the live parts is read without it', async () => {
    const s = await secondSetup()
    await s.voided()
    await s.resume()
    await s.f.repos.ibHoldRepo.insert({ runId: s.runId, fromDate: IB_TODAY, toDate: NEXT, reason: 'no-data' })
    const parts = await partsOn(s, NEXT)
    const [first, second] = lists(s)
    const liveSince = utcStampDate(second!.createdAt).getTime() / 1000
    expect(parts.voidedDays).toEqual([{ tradeDate: IB_TODAY, liveSince }])
    expect(checkLog(first!, parts).now.kind).not.toBe('held')
    expect(checkLog(second!, parts).now.kind).toBe('held')
    // With no live part every list of the day is a void one.
    const none: IbParts = { ...parts, voidedDays: [{ tradeDate: IB_TODAY, liveSince: null }] }
    expect(checkLog(second!, none).now.kind).not.toBe('held')
  })
})
