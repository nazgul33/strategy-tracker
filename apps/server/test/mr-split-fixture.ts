import { fileURLToPath } from 'node:url'
import { readMigrationFiles, type MigrationMeta } from 'drizzle-orm/migrator'
import { getDb } from '../src/db/client'

// Shared by db-mr-split.test.ts only.
export const RENAMES: readonly (readonly [from: string, to: string])[] = [
  'pool_edits', 'buckets', 'orders', 'fills', 'ledger', 'pending_fills', 'fill_corrections', 'vision_reviews', 'sim_runs', 'sim_days',
].map((t) => [t, `mr_${t}`] as const)

export type ScratchDb = Awaited<ReturnType<typeof getDb>>

const migrationsFolder = fileURLToPath(new URL('../db/migrations', import.meta.url))

export const allMigrations = (): MigrationMeta[] => readMigrationFiles({ migrationsFolder })

export async function withScratch<T>(tag: string, fn: (db: ScratchDb) => Promise<T>): Promise<T> {
  const name = `st_mrsplit_${tag}_${Date.now().toString(36)}_${process.pid.toString(36)}`
  if (!/^st_mrsplit_[a-z0-9_]+$/.test(name)) throw new Error(`unexpected scratch db name '${name}'`)
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const parent = await getDb(url.toString())
  let scratch: ScratchDb | undefined
  let created = false
  try {
    await parent.$client.query(`CREATE DATABASE \`${name}\``)
    created = true
    url.pathname = `/${name}`
    scratch = await getDb(url.toString())
    return await fn(scratch)
  } finally {
    try {
      try {
        await scratch?.$client.end()
      } finally {
        if (created) await parent.$client.query(`DROP DATABASE IF EXISTS \`${name}\``)
      }
    } finally {
      await parent.$client.end()
    }
  }
}

export async function rows(db: ScratchDb, q: string): Promise<Record<string, unknown>[]> {
  const [r] = await db.$client.query(q)
  return (r as Record<string, unknown>[]).map((x) => ({ ...x }))
}

async function tableNames(db: ScratchDb): Promise<string[]> {
  const found = await rows(db, "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME <> '__drizzle_migrations' ORDER BY TABLE_NAME")
  return found.map((r) => String(r.name))
}

export async function dumpSchema(db: ScratchDb): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const t of await tableNames(db)) {
    const [row] = await rows(db, `SHOW CREATE TABLE \`${t}\``)
    out[t] = String(row!['Create Table']).replace(/ AUTO_INCREMENT=\d+/, '')
  }
  return out
}
