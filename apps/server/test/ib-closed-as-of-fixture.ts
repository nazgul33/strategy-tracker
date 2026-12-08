import { expect } from 'bun:test'
import { A_DAY, A_NEXT, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp, WED, WED_AM } from './ib-assumed-http-fixture'
import { listIbLog } from './ib-http-fixture'

/** The stored closes of the scenario (the high of each is its close + 0.10): 100 shares are held from 12-01 and every day's orders are `DAY_ORDERS`. */
export const CLOSES: [string, bigint][] = [
  ['2026-11-30', 315_000n], ['2026-12-01', 315_000n], ['2026-12-02', 316_000n], ['2026-12-03', 312_000n], ['2026-12-04', 318_000n], [A_DAY, 320_000n], [A_NEXT, 310_000n],
]

/**
 * A run holding 100 shares with orders sent on 12-07, 12-08 and 12-09 and the closes of `CLOSES` and `more`, with the clock at `at` (10:00 on
 * 12-09 by default); no close is stored for 12-09 unless `more` has it. The run is not closed yet.
 */
export async function seededRun(at = WED_AM, more: [string, bigint][] = []) {
  const s = await assumedHttp(at)
  await s.hold(100)
  for (const [day, close] of [...CLOSES, ...more]) await s.close(day, close, close + 1_000n)
  for (const day of [A_DAY, A_NEXT, WED]) await s.sent(day, DAY_ORDERS)
  return s
}
export type SeededRun = Awaited<ReturnType<typeof seededRun>>

export const closeRun = async (s: SeededRun): Promise<void> => {
  expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'closed' })).status).toBe(200)
}

/** `seededRun`, closed at `at`. */
export async function closedScenario(at = WED_AM, more: [string, bigint][] = []) {
  const s = await seededRun(at, more)
  await closeRun(s)
  return s
}

/** `laterSplits` (what a closed run shows of splits after its close) and the close date itself are not part of what must stay put. */
const withoutLaterSplits = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x) => (k === 'laterSplits' || k === 'closedOn' ? undefined : x)))

/** Everything a reader of the run shows that must not move once the run is closed and its close day's close is stored. */
export async function reading(s: SeededRun) {
  const body = (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
  const list = (await s.req('GET', '/api/ib/runs')).body.find((r: { id: number }) => r.id === s.runId)
  return withoutLaterSplits({
    books: body.books, lastClose: body.lastClose, pendingCount: body.pendingCount, cycle: body.cycle,
    plan: {
      lastClose: body.plan.lastClose, prevCloses: body.plan.prevCloses, t: body.plan.t, mode: body.plan.mode, date: body.plan.date,
      assumedDays: body.plan.assumedDays, assumedSplits: body.plan.assumedSplits,
    },
    cycles: (await s.req('GET', `/api/ib/runs/${s.runId}/cycles`)).body, log: await listIbLog(s.req, s.runId), list,
  })
}
