import { sql } from 'drizzle-orm'
import type { Db } from '../src/db/db-type'

export const INT_MAX = 2147483647

/** The ids above `high`, one after the other; throws before one would pass the INT maximum. */
export function idsAbove(high: number): () => number {
  let last = high
  return () => {
    if (last >= INT_MAX) throw new Error(`freshRunIds: no run id left above ${high} (INT maximum ${INT_MAX})`)
    return ++last
  }
}

// st_test keeps every run's rows, so a run id picked by chance can already have rows; ids above every stored one cannot.
export async function freshRunIds(db: Pick<Db, 'execute'>): Promise<() => number> {
  const [columns] = (await db.execute(sql`
    SELECT table_name AS t, column_name AS c FROM information_schema.columns
    WHERE table_schema = DATABASE() AND column_name IN ('run_id', 'cycle_id')
    UNION SELECT 'strategy_runs', 'id'`)) as unknown as [Array<{ t: string; c: string }>]
  const maxima = columns.map(({ t, c }) => `SELECT MAX(\`${c}\`) AS m FROM \`${t}\``).join(' UNION ALL ')
  const [rows] = (await db.execute(sql.raw(maxima))) as unknown as [Array<{ m: number | string | null }>]
  return idsAbove(Math.max(0, ...rows.map((r) => Number(r.m ?? 0))))
}
