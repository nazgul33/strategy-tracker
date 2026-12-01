import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: the rows listSent reads', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const newRun = () => {
    const u = `${Date.now()}`
    return repos.ibRunRepo.create({
      ticker: 'S' + u.slice(-10), name: 'ib-sent-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }

  test('the cycle number is read from the state in SQL; a state that is not JSON or has no integer cycleSeq gives null, and reading does not throw', async () => {
    const runId = await newRun()
    const log = (tradeDate: string, stateJson: string) => repos.ibDayLogRepo.insert({ runId, tradeDate, kind: 'morning', stateJson, ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    const normal = await log('2026-11-03', JSON.stringify({ kind: 'first-half', cycleSeq: 3, big: 'x'.repeat(1000) }))
    const broken = await log('2026-11-04', '{not json')
    const none = await log('2026-11-05', JSON.stringify({ kind: 'first-half' }))
    const text = await log('2026-11-06', JSON.stringify({ cycleSeq: '2' }))
    const fraction = await log('2026-11-09', JSON.stringify({ cycleSeq: 1.5 }))
    const nul = await log('2026-11-10', 'null')
    const list = await log('2026-11-11', '[1,2]')
    const rows = await repos.ibDayLogRepo.listSent(runId, '2026-11-03')
    const sentAt = expect.any(Number)
    expect(rows).toEqual([
      { id: normal, tradeDate: '2026-11-03', ordersJson: '[]', cycleSeq: 3, sentAt },
      { id: broken, tradeDate: '2026-11-04', ordersJson: '[]', cycleSeq: null, sentAt },
      { id: none, tradeDate: '2026-11-05', ordersJson: '[]', cycleSeq: null, sentAt },
      { id: text, tradeDate: '2026-11-06', ordersJson: '[]', cycleSeq: null, sentAt },
      { id: fraction, tradeDate: '2026-11-09', ordersJson: '[]', cycleSeq: null, sentAt },
      { id: nul, tradeDate: '2026-11-10', ordersJson: '[]', cycleSeq: null, sentAt },
      { id: list, tradeDate: '2026-11-11', ordersJson: '[]', cycleSeq: null, sentAt },
    ])
    expect(typeof rows[0]!.cycleSeq).toBe('number')
  })

  test('ordersForDates answers the orders of the row latestForDate gives, one query for the days, and nothing for a day with no row of the kinds', async () => {
    const runId = await newRun()
    const other = await newRun()
    const log = (run: number, tradeDate: string, kind: 'morning' | 'resend' | 'provisional' | 'skipped' | 'paused', ordersJson: string) =>
      repos.ibDayLogRepo.insert({ runId: run, tradeDate, kind, stateJson: '{"cycleSeq":1}', ordersJson, explainJson: '[]', engineVersion: 3 })
    await log(runId, '2026-11-03', 'morning', '["morning 03"]')
    const resend = await log(runId, '2026-11-03', 'resend', '["resend 03"]')
    await log(runId, '2026-11-04', 'provisional', '["provisional 04"]')
    await log(runId, '2026-11-05', 'morning', '["morning 05"]')
    await log(runId, '2026-11-05', 'skipped', '["skipped 05"]')
    await log(other, '2026-11-09', 'morning', '["other 09"]')
    const days = ['2026-11-09', '2026-11-05', '2026-11-04', '2026-11-03', '2026-11-06']
    const kinds = ['morning', 'resend'] as const
    const rows = await repos.ibDayLogRepo.ordersForDates(runId, days, kinds)
    expect(rows).toEqual([
      { tradeDate: '2026-11-03', ordersJson: '["resend 03"]' },
      { tradeDate: '2026-11-05', ordersJson: '["morning 05"]' },
    ])
    expect(rows.every((r) => Object.keys(r).sort().join() === 'ordersJson,tradeDate')).toBe(true)
    for (const d of days) {
      const latest = await repos.ibDayLogRepo.latestForDate(runId, d, kinds)
      expect(rows.find((r) => r.tradeDate === d)?.ordersJson ?? null).toBe(latest?.ordersJson ?? null)
    }
    expect((await repos.ibDayLogRepo.latestForDate(runId, '2026-11-03', kinds))!.id).toBe(resend)
    expect(await repos.ibDayLogRepo.ordersForDates(runId, days, ['provisional'])).toEqual([{ tradeDate: '2026-11-04', ordersJson: '["provisional 04"]' }])
    expect(await repos.ibDayLogRepo.ordersForDates(runId, [], kinds)).toEqual([])
    expect(await repos.ibDayLogRepo.ordersForDates(runId, days, [])).toEqual([])
  })

  test('listSent and sentForDates answer when each row was written, in whole seconds; sentForDates answers every sent row of the days and nothing for no day', async () => {
    const runId = await newRun()
    const other = await newRun()
    const log = (run: number, tradeDate: string, kind: 'morning' | 'resend' | 'skipped', ordersJson: string) =>
      repos.ibDayLogRepo.insert({ runId: run, tradeDate, kind, stateJson: '{"cycleSeq":1}', ordersJson, explainJson: '[]', engineVersion: 3 })
    const first = await log(runId, '2026-11-03', 'morning', '["first 03"]')
    await log(runId, '2026-11-04', 'skipped', '["skipped 04"]')
    const second = await log(runId, '2026-11-03', 'resend', '["second 03"]')
    const third = await log(runId, '2026-11-05', 'morning', '["third 05"]')
    await log(other, '2026-11-03', 'morning', '["other 03"]')
    const listed = await repos.ibDayLogRepo.listSent(runId, '2026-11-03')
    expect(listed.map((r) => r.id)).toEqual([first, second, third])
    const now = Date.now() / 1000
    for (const r of listed) {
      expect(Number.isInteger(r.sentAt)).toBe(true)
      expect(Math.abs(r.sentAt - now)).toBeLessThan(5)
    }
    const one = await repos.ibDayLogRepo.sentForDates(runId, ['2026-11-03'])
    expect(one).toEqual([
      { id: first, tradeDate: '2026-11-03', ordersJson: '["first 03"]', cycleSeq: 1, sentAt: listed[0]!.sentAt },
      { id: second, tradeDate: '2026-11-03', ordersJson: '["second 03"]', cycleSeq: 1, sentAt: listed[1]!.sentAt },
    ])
    expect((await repos.ibDayLogRepo.sentForDates(runId, ['2026-11-05', '2026-11-04', '2026-11-03'])).map((r) => r.id)).toEqual([first, second, third])
    expect(await repos.ibDayLogRepo.sentForDates(runId, ['2026-11-04'])).toEqual([])
    expect(await repos.ibDayLogRepo.sentForDates(runId, [])).toEqual([])
  })
})
