import { describe, test, expect } from 'bun:test'
import { getDb } from '../src/db/client'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('the DB test session', () => {
  test('the DB suite runs in a scratch database of its own', async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    try {
      const [name] = (await db.$client.query('SELECT DATABASE() AS name'))[0] as { name: string }[]
      expect(name!.name.startsWith('st_t_')).toBe(true)
      const [tables] = await db.$client.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'strategy_runs'")
      expect(Number((tables as { n: number | string }[])[0]!.n)).toBe(1)
      expect(process.env.TEST_DATABASE_SERVER_URL).toBeTruthy()
    } finally {
      await db.$client.end()
    }
  })
})
