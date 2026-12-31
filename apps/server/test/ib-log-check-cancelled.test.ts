import { describe, expect, test } from 'bun:test'
import { markCancelled } from '../src/domain/ib/cancel-day'
import { loadIbParts } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import { cancelForSplit } from '../src/wire/ib-day-cancel'
import { IB_PREV, IB_TODAY, ibFill } from './ib-day-fixture'
import { NEXT, pause, record, resume, runOf, type Day } from './ib-pause-fixture'
import { fixedDay } from './ib-plan-fixture'

const SAME = { same: true, fields: [], ordersChanged: false }

/** The checks of the day's sent rows, read on the day itself and on the next trading day. */
async function checks(d: Day) {
  const rows = d.f.ib.logs.filter((l) => l.kind === 'morning' || l.kind === 'resend')
  const out = []
  for (const readDay of [IB_TODAY, NEXT]) {
    const parts = await loadIbParts(await runOf(d), d.f.repos, readDay)
    for (const row of rows) {
      const { same, fields, ordersChanged } = checkLog(row, parts)
      out.push({ readDay, kind: row.kind, same, fields, ordersChanged })
    }
  }
  return out
}

/** A fixed day with its message sent once more: a `morning` and a `resend` row. */
async function sentTwice() {
  const d = await fixedDay()
  d.at('10:30')
  expect((await d.req('POST', `/api/ib/runs/${d.runId}/resend`)).status).toBe(200)
  d.at('11:00')
  return d
}

const all = (answer: object) => ['morning', 'resend', 'morning', 'resend'].map((kind) => expect.objectContaining({ kind, ...answer }))

describe("checkLog on a cancelled day's sent rows", () => {
  test.each([['resumed', true], ['still paused', false]])('cancelled by a pause (%s): the same on the day and the next trading day', async (_, resumed) => {
    const d = await sentTwice()
    expect((await pause(d)).status).toBe(200)
    if (resumed) expect((await resume(d)).status).toBe(200)
    expect(await checks(d)).toEqual(all(SAME))
  })

  test('cancelled by a split: the same on the day and the next trading day', async () => {
    const d = await sentTwice()
    const logged = (await markCancelled(d.f.repos, d.runId, IB_TODAY, { cause: 'split', splitOn: NEXT }))!
    logged.turn!.done()
    expect(await checks(d)).toEqual(all(SAME))
  })

  test('cancelled by a split that also held the run: the same on both days', async () => {
    const d = await sentTwice()
    const logged = (await markCancelled(d.f.repos, d.runId, IB_TODAY, { cause: 'split', splitOn: NEXT }))!
    logged.turn!.done()
    await d.f.repos.ibHoldRepo.insert({ runId: d.runId, fromDate: IB_TODAY, toDate: null, reason: 'split-suspected' })
    expect(await checks(d)).toEqual(all(SAME))
  })

  test('cancelled by a recorded split of the day: the answer of the same rows not cancelled, which differ by the split', async () => {
    const plain = await sentTwice()
    await record(plain.f)
    const d = await sentTwice()
    await record(d.f)
    await cancelForSplit(d.after, { ticker: 'TQQQ', effectiveOn: IB_TODAY }, 'a recorded split')
    const answers = await checks(d)
    expect(answers).toEqual(await checks(plain))
    expect(answers).toEqual(all({ same: false }))
  })

  test('books that really changed still differ', async () => {
    const d = await sentTwice()
    await pause(d)
    await resume(d)
    await ibFill(d.f, d.runId, 'buy', 5, 90_000n, IB_PREV)
    expect(await checks(d)).toEqual(all({ same: false, ordersChanged: true }))
  })

  test('the day hold of a day not cancelled still counts from the next trading day', async () => {
    const d = await sentTwice()
    await d.f.repos.ibHoldRepo.insert({ runId: d.runId, fromDate: IB_TODAY, toDate: NEXT, reason: 'no-data' })
    expect(await checks(d)).toEqual(['morning', 'resend', 'morning', 'resend'].map((kind, i) => expect.objectContaining({ kind, same: i < 2 })))
  })
})
