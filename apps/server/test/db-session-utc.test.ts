import { describe, test, expect, beforeAll } from 'bun:test'
import type { Pool, RowDataPacket } from 'mysql2/promise'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const asEpoch = (plain: string) => Date.parse(plain.replace(' ', 'T') + 'Z') / 1000

describeIf('db session is UTC', () => {
  let pool: Pool
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    pool = db.$client as unknown as Pool
  })

  test('every pooled connection runs its session in UTC', async () => {
    const conns = await Promise.all(Array.from({ length: 5 }, () => pool.getConnection()))
    try {
      for (const conn of conns) {
        const [rows] = await conn.query<RowDataPacket[]>('SELECT @@session.time_zone AS tz')
        expect(rows[0]!.tz).toBe('+00:00')
      }
    } finally {
      for (const conn of conns) conn.release()
    }
  })

  test('a default timestamp and now() read back as UTC text', async () => {
    const mark = `utc-${Date.now()}-${process.pid}`
    await repos.notificationRepo.insert({ runId: null, chatId: 'web', text: mark })
    const [rows] = await pool.query<RowDataPacket[]>('SELECT sent_at AS plain, UNIX_TIMESTAMP(sent_at) AS epoch FROM notifications WHERE text = ?', [mark])
    const [now] = await pool.query<RowDataPacket[]>('SELECT NOW() AS plain, UNIX_TIMESTAMP() AS epoch')
    for (const row of [rows[0]!, now[0]!]) {
      expect(asEpoch(String(row.plain))).toBe(Number(row.epoch))
      expect(Math.abs(asEpoch(String(row.plain)) - Date.now() / 1000)).toBeLessThan(60)
    }
  })

  test('FROM_UNIXTIME writes the instant as UTC text', async () => {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT FROM_UNIXTIME(1797030182) AS t')
    expect(rows[0]!.t).toBe('2026-12-11 23:03:02')
  })

  test('a JS Date parameter is written as UTC', async () => {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT UNIX_TIMESTAMP(?) AS epoch', [new Date('2026-12-11T23:03:02Z')])
    expect(Number(rows[0]!.epoch)).toBe(1797030182)
  })
})
