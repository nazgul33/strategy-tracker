import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

describeIf('db integration: the day log rows\' cycle number and moment', () => {
  let repos: ReturnType<typeof getRepos>
  let db: Awaited<ReturnType<typeof getDb>>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  // the millisecond alone is not unique: two runs made in one millisecond took one name
  let seq = 0
  const newRun = () => {
    const u = `${Date.now()}${seq++}`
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
    const rows = await repos.ibDayLogRepo.listLight(runId)
    expect(rows.map((r) => [r.id, r.cycleSeq])).toEqual([[normal, 3], [broken, null], [none, null], [text, null], [fraction, null], [nul, null], [list, null]])
    expect(typeof rows[0]!.cycleSeq).toBe('number')
  })

  test('listForDate answers when each row was written, in whole seconds, by the database\'s clock for a row without `at`', async () => {
    const runId = await newRun()
    const log = (kind: 'morning' | 'resend') => repos.ibDayLogRepo.insert({ runId, tradeDate: '2026-11-03', kind, stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    const ids = [await log('morning'), await log('resend')]
    const listed = await repos.ibDayLogRepo.listForDate(runId, '2026-11-03')
    expect(listed.map((r) => r.id)).toEqual(ids)
    // Without `at` the database's own clock stamps the row: read it back, as the database says it is now.
    const [[{ now }]] =  (await db.$client.query('SELECT unix_timestamp() AS now')) as unknown as [{ now: string | number }[]]
    for (const r of listed) {
      expect(Number.isInteger(r.at)).toBe(true)
      expect(Math.abs(r.at - Number(now))).toBeLessThanOrEqual(5)
    }
  })

  test('an insert with `at` reads back that moment exactly, whatever the database\'s clock; every kind of row takes it', async () => {
    const runId = await newRun()
    const log = (tradeDate: string, kind: 'morning' | 'resend' | 'skipped', at?: number) =>
      repos.ibDayLogRepo.insert({ runId, tradeDate, kind, stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3, ...(at === undefined ? {} : { at }) })
    // 04:30:00 New York on 2026-12-08, a moment in the past of the database's clock and one in its future; the day before the winter clock change and a summer moment.
    const moments = [Date.parse('2026-12-08T09:30:00Z') / 1000, Date.parse('2030-06-03T08:30:01Z') / 1000, Date.parse('2026-03-08T06:59:59Z') / 1000]
    const ids = [await log('2026-11-03', 'morning', moments[0]), await log('2026-11-04', 'resend', moments[1]), await log('2026-11-05', 'morning', moments[2])]
    for (const [i, tradeDate] of ['2026-11-03', '2026-11-04', '2026-11-05'].entries()) {
      expect((await repos.ibDayLogRepo.listForDate(runId, tradeDate)).map((r) => [r.id, r.at])).toEqual([[ids[i], moments[i]]])
    }
    // createdAt as the row's own read says it: the same instant.
    const skipped = await log('2026-11-06', 'skipped', moments[0])
    const row = await repos.ibDayLogRepo.get(runId, skipped)
    const [[{ seconds }]] = (await db.$client.query('SELECT unix_timestamp(created_at) AS seconds FROM ib_day_logs WHERE id = ?', [skipped])) as unknown as [{ seconds: string | number }[]]
    expect(Number(seconds)).toBe(moments[0]!)
    expect(row!.id).toBe(skipped)
  })
})
