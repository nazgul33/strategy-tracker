import { afterAll } from 'bun:test'
import { getDb, applyMigrations } from '../apps/server/src/db/client'

import { SCRATCH_NAME, dropStaleScratch } from './test-db-sweep'

function stamp(d: Date): string {
  return d.toISOString().slice(0, 19).replace(/[-:T]/g, '')
}

async function startSession(serverUrl: string): Promise<void> {
  const admin = (await getDb(serverUrl)).$client
  const scratch = `st_t_${stamp(new Date())}_${process.pid.toString(36)}`
  if (!SCRATCH_NAME.test(scratch)) throw new Error(`unexpected scratch db name '${scratch}'`)
  try {
    await dropStaleScratch(admin, Date.now())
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
