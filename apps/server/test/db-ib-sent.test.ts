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
    expect(rows).toEqual([
      { id: normal, tradeDate: '2026-11-03', ordersJson: '[]', cycleSeq: 3 },
      { id: broken, tradeDate: '2026-11-04', ordersJson: '[]', cycleSeq: null },
      { id: none, tradeDate: '2026-11-05', ordersJson: '[]', cycleSeq: null },
      { id: text, tradeDate: '2026-11-06', ordersJson: '[]', cycleSeq: null },
      { id: fraction, tradeDate: '2026-11-09', ordersJson: '[]', cycleSeq: null },
      { id: nul, tradeDate: '2026-11-10', ordersJson: '[]', cycleSeq: null },
      { id: list, tradeDate: '2026-11-11', ordersJson: '[]', cycleSeq: null },
    ])
    expect(typeof rows[0]!.cycleSeq).toBe('number')
  })
})
