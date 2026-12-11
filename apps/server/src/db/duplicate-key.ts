// errno 1062 / ER_DUP_ENTRY, either raw or wrapped by drizzle (the driver error is on `.cause`).
// With `key`, only a duplicate whose message names that unique key counts.
export function isDuplicateKey(e: unknown, key?: string): boolean {
  for (const err of [e, (e as { cause?: unknown } | null)?.cause]) {
    const c = err as { code?: string; errno?: number; sqlMessage?: string; message?: string } | null | undefined
    if (!c || (c.code !== 'ER_DUP_ENTRY' && c.errno !== 1062)) continue
    if (key === undefined || String(c.sqlMessage ?? c.message ?? '').includes(key)) return true
  }
  return false
}
