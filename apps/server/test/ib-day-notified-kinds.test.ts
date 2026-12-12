import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, ibDaySetup, ibFill, seedCloses } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'

// `broadcastNotice` names a notice's kind only in the line it logs for a failure, so each test fails its notification insert and reads the kinds back.
let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

const failNotices = (s: { f: Awaited<ReturnType<typeof ibDaySetup>>['f'] }): void => { s.f.repos.notificationRepo.insert = async () => { throw new Error('notifications down') } }
const kindsOf = (): unknown[] => errors.mock.calls.filter((c) => c[0] === 'notice failed:').map((c) => c[1])

describe('the kind each message of the 04:30 job is filed under', () => {
  test('the orders of a run are filed as ib-orders', async () => {
    const s = await ibDaySetup()
    failNotices(s)
    await runIbMorning(s.deps, { kind: 'early' })
    expect(kindsOf()).toEqual(['ib-orders'])
  })

  test('a split hold is filed as ib-split', async () => {
    const s = await ibDaySetup()
    failNotices(s)
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n], [IB_PREV, 50_000n]])
    await runIbMorning(s.deps, { kind: 'early' })
    expect(kindsOf()).toEqual(['ib-split'])
  })

  test('a skipped day is filed as ib-skipped', async () => {
    const s = await ibDaySetup({}, { close: 'throw' })
    failNotices(s)
    await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
    await runIbMorning(s.deps, { kind: 'early' })
    expect(kindsOf()).toEqual(['ib-skipped'])
  })

  test('the final message of a held day is filed as ib-skipped', async () => {
    const s = await waiting()
    failNotices(s)
    await runIbMorning(s.deps, { kind: 'early' })
    errors.mockClear()
    await runIbMorning(s.deps, { kind: 'final' })
    expect(kindsOf()).toEqual(['ib-skipped'])
  })

  test('the message of a run waiting to be settled is filed as ib-waiting', async () => {
    const s = await ibDaySetup()
    failNotices(s)
    s.f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])
    await runIbMorning(s.deps, { kind: 'early' })
    expect(kindsOf()).toEqual(['ib-waiting'])
  })

  test('a run error is filed as run-error', async () => {
    const s = await ibDaySetup()
    failNotices(s)
    s.f.repos.ibFillRepo.listForRun = async () => { throw new Error('db down') }
    await runIbMorning(s.deps, { kind: 'early' })
    expect(kindsOf()).toEqual(['run-error'])
  })

  test('a run list error is filed as ib-list-error', async () => {
    const s = await ibDaySetup()
    failNotices(s)
    s.f.repos.ibRunRepo.list = async () => { throw new Error('list down') }
    await runIbMorning(s.deps, { kind: 'early' })
    expect(kindsOf()).toEqual(['ib-list-error'])
  })
})
