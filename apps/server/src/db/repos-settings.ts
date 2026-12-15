import { inArray } from 'drizzle-orm'
import * as s from './schema'
import type { DbOrTx } from './db-type'

export interface SettingsRepo {
  getAll(): Promise<Record<string, string>>
  /** Inserts the row or overwrites its value. */
  set(key: string, value: string): Promise<void>
  /** Deletes the row; a key with no row is not an error. */
  remove(key: string): Promise<void>
  /** Writes every pair of `sets` and deletes every key of `removes` in one transaction: a failing write stores and deletes nothing. */
  setMany(sets: Record<string, string>, removes?: string[]): Promise<void>
}

export function getSettingsRepo(db: DbOrTx): SettingsRepo {
  return {
    async getAll() {
      const rows = await db.select().from(s.settings)
      const out: Record<string, string> = {}
      for (const r of rows) out[r.key] = r.value
      return out
    },
    async set(key, value) {
      await db.insert(s.settings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } })
    },
    async remove(key) {
      await db.delete(s.settings).where(inArray(s.settings.key, [key]))
    },
    async setMany(sets, removes = []) {
      await db.transaction(async (tx) => {
        for (const [key, value] of Object.entries(sets)) {
          await tx.insert(s.settings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } })
        }
        if (removes.length > 0) await tx.delete(s.settings).where(inArray(s.settings.key, removes))
      })
    },
  }
}
