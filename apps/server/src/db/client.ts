import { drizzle } from 'drizzle-orm/mysql2'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import mysql from 'mysql2/promise'
import path from 'node:path'
import * as schema from './schema'
import type { Db } from './db-type'

let activePool: mysql.Pool | null = null

export const SESSION_TIME_ZONE = '+00:00'

export type SessionConn = { query(sql: string, done: (err: unknown) => void): unknown; destroy(): void }

// mysql2 emits `connection` for a new pooled connection after it connects and
// before the caller gets it, so this SET is the connection's first command and
// every later query on it is queued behind the SET. A connection whose SET fails
// is destroyed, never used in another zone.
export function pinSessionUtc(pool: { on(event: 'connection', listener: (conn: SessionConn) => void): unknown }): void {
  pool.on('connection', (conn) => {
    conn.query(`SET time_zone = '${SESSION_TIME_ZONE}'`, (err) => {
      if (!err) return
      console.error('could not set the database session time zone to UTC; dropping the connection', err)
      conn.destroy()
    })
  })
}

export async function getDb(databaseUrl: string) {
  // dateStrings: DATE/DATETIME/TIMESTAMP columns arrive from the driver as plain
  // strings, never Date objects — the schema columns use mode: 'string' to pass
  // them straight through to the JSON wire as `YYYY-MM-DD` / `YYYY-MM-DD HH:MM:SS`.
  // TIMESTAMP columns are read and written in UTC: every session is pinned to UTC
  // (pinSessionUtc), so the plain strings on the wire are UTC, and timezone 'Z'
  // sends a JS Date parameter as UTC text.
  const pool = mysql.createPool({ uri: databaseUrl, dateStrings: true, timezone: 'Z' })
  // The typings of the promise pool's `connection` event name the promise connection; at run time mysql2 hands over the callback-style one.
  pinSessionUtc(pool as unknown as Parameters<typeof pinSessionUtc>[0])
  activePool = pool
  return drizzle(pool, { schema, mode: 'default' })
}

export async function closeDb(): Promise<void> {
  const pool = activePool
  activePool = null
  if (pool) await pool.end()
}

export async function applyMigrations(db: Db) {
  const migrationsFolder = path.resolve(process.cwd(), 'apps/server/db/migrations')
  await migrate(db, { migrationsFolder })
}
