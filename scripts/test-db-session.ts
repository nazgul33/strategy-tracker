import { afterAll } from 'bun:test'
import { getDb, applyMigrations } from '../apps/server/src/db/client'

const DAY_MS = 24 * 60 * 60 * 1000
const NAME = /^st_t_(\d{14})_[a-z0-9]+$/

function stamp(d: Date): string {
  return d.toISOString().slice(0, 19).replace(/[-:T]/g, '')
}

function stampMs(s: string): number {
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14))
}

async function startSession(serverUrl: string): Promise<void> {
  const admin = (await getDb(serverUrl)).$client
  const scratch = `st_t_${stamp(new Date())}_${process.pid.toString(36)}`
  if (!NAME.test(scratch)) throw new Error(`unexpected scratch db name '${scratch}'`)
  try {
    const [rows] = await admin.query("SHOW DATABASES LIKE 'st\\_t\\_%'")
    for (const row of rows as Record<string, string>[]) {
      const name = Object.values(row)[0]!
      const m = NAME.exec(name)
      if (m && Date.now() - stampMs(m[1]!) > DAY_MS) await admin.query(`DROP DATABASE IF EXISTS \`${name}\``)
    }
    await admin.query(`CREATE DATABASE \`${scratch}\``)
  } catch (e) {
    await admin.end()
    throw e
  }
  const url = new URL(serverUrl)
  url.pathname = `/${scratch}`
  try {
    const db = await getDb(url.toString())
    try {
      await applyMigrations(db)
    } finally {
      await db.$client.end()
    }
  } catch (e) {
    await admin.query(`DROP DATABASE IF EXISTS \`${scratch}\``).catch(() => {})
    await admin.end()
    throw e
  }
  process.env.TEST_DATABASE_SERVER_URL = serverUrl
  process.env.TEST_DATABASE_URL = url.toString()
  afterAll(async () => {
    try {
      await admin.query(`DROP DATABASE IF EXISTS \`${scratch}\``)
    } catch (e) {
      console.error(`could not drop scratch database ${scratch}:`, e)
    } finally {
      await admin.end().catch(() => {})
    }
  })
}

const serverUrl = process.env.TEST_DATABASE_URL
if (serverUrl) await startSession(serverUrl)
