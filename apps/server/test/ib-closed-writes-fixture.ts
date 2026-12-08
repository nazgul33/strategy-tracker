import { expect } from 'bun:test'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { WED } from './ib-assumed-http-fixture'
import { CLOSES, seededRun } from './ib-closed-as-of-fixture'

/** The close date, and the first day after it. */
export const C = WED
export const LATER = '2026-12-10'
export const MON_AM = '2026-12-14T15:00:00Z'
export const SAT_AM = '2026-12-12T15:00:00Z'

/** A 2-for-1 provider split of the day. */
export const split = (s: Awaited<ReturnType<typeof seededRun>>, day: string) =>
  s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: day, numerator: 2, denominator: 1 }, [])

/**
 * The seeded run (100 shares, orders sent on 12-07 to 12-09, closes up to 12-08), closed at 10:00 on C = 12-09, with the close of C stored, a
 * provider 2-for-1 split dated 12-10 recorded (every stored close halved, as adjusted) and the clock on Monday 2026-12-14 at 10:00 New York.
 * `splitOn`: further provider splits recorded before the close halving; `closeOfC`: the close of C as the run reads it.
 */
export async function closedAtC(splitOn: string[] = [], closeOfC = 320_000n) {
  const s = await seededRun()
  expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'closed' })).status).toBe(200)
  await s.close(C, closeOfC, closeOfC + 1_000n)
  for (const day of [...splitOn, LATER]) await split(s, day)
  for (const [day, close] of [...CLOSES, [C, closeOfC] as [string, bigint]]) await s.close(day, close / 2n, (close + 1_000n) / 2n)
  s.setNow(MON_AM)
  return s
}
export type ClosedAtC = Awaited<ReturnType<typeof closedAtC>>

export const refusedAfter = (closedOn: string) => ({ status: 422, body: { error: 'ib-run-closed-after', closedOn } })

export { A_DAY, A_NEXT }
