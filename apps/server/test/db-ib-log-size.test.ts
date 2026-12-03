import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

// The state of a plan lists every open assumed day with every order sent that day, and the explanation has steps for each:
// both pass the 65,535 bytes of a TEXT column once enough days are unsettled, and the 04:30 job writes the row before it sends.
describeIf('db integration: a long IB daily log row', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  /** JSON text of exactly `bytes` bytes that no prefix of itself equals: every tenth character is a running digit. */
  const jsonOf = (bytes: number): string => {
    const head = '{"pad":"'
    const tail = '"}'
    let pad = ''
    for (let i = 0; pad.length < bytes - head.length - tail.length; i++) pad += i % 10 === 0 ? String((i / 10) % 10) : 'x'
    return head + pad + tail
  }

  test('a state and an explanation above 64 KB are stored and read back byte for byte', async () => {
    const u = `${Date.now()}`
    const runId = await repos.ibRunRepo.create({
      ticker: 'L' + u.slice(-10), name: 'ib-log-size-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
    const stateJson = jsonOf(100_000)
    const explainJson = jsonOf(70_000)
    expect([Buffer.byteLength(stateJson), Buffer.byteLength(explainJson)]).toEqual([100_000, 70_000])
    const id = await repos.ibDayLogRepo.insert({ runId, tradeDate: '2026-11-03', kind: 'morning', stateJson, ordersJson: '[]', explainJson, engineVersion: 3 })
    const row = (await repos.ibDayLogRepo.get(runId, id))!
    // Lengths first: a failure then prints two numbers, not 100,000 characters.
    expect([row.stateJson.length, row.explainJson.length]).toEqual([100_000, 70_000])
    expect(row.stateJson === stateJson).toBe(true)
    expect(row.explainJson === explainJson).toBe(true)
    const [listed] = await repos.ibDayLogRepo.listForDate(runId, '2026-11-03')
    expect(listed!.stateJson === stateJson && listed!.explainJson === explainJson).toBe(true)
  })
})
