// The DB test session's sweep of stale scratch databases; apart from the preload so a test can import it without starting a session.
export const SCRATCH_NAME = /^st_t_(\d{14})_[a-z0-9]+$/
const DAY_MS = 24 * 60 * 60 * 1000

export interface SweepConn {
  query(sql: string): Promise<unknown>
}

function stampMs(s: string): number {
  return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14))
}

export async function dropStaleScratch(
  admin: SweepConn,
  nowMs: number,
  warn: (message: string, error: unknown) => void = console.warn,
): Promise<string[]> {
  const [rows] = (await admin.query("SHOW DATABASES LIKE 'st\\_t\\_%'")) as [Record<string, string>[], unknown]
  const dropped: string[] = []
  for (const row of rows) {
    const name = Object.values(row)[0]!
    const m = SCRATCH_NAME.exec(name)
    if (!m || nowMs - stampMs(m[1]!) <= DAY_MS) continue
    try {
      await admin.query(`DROP DATABASE IF EXISTS \`${name}\``)
      dropped.push(name)
    } catch (e) {
      warn(`could not drop stale scratch database ${name}:`, e)
    }
  }
  return dropped
}
