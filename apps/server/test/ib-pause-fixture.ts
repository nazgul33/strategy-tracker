import { nyInstant } from '../src/sim/ib-sim-prices'
import { takeSendTurn } from '../src/domain/send-turns'
import { IB_TODAY, type Fakes } from './ib-day-fixture'
import type { holdingDay } from './ib-plan-fixture'

export const PAUSED = 'You paused this run'
export const NEXT = '2026-12-09'

export type Day = Awaited<ReturnType<typeof holdingDay>>

const patch = (d: Day, status: 'paused' | 'active') => d.req('PATCH', `/api/ib/runs/${d.runId}`, { status })
export const pause = (d: Day) => patch(d, 'paused')
export const resume = (d: Day) => patch(d, 'active')
export const pauses = (sent: string[]) => sent.filter((s) => s.includes(PAUSED))
export const cancelRows = (f: Fakes) => f.ib.logs.filter((l) => l.kind === 'cancelled')
export const runOf = async (d: Day) => (await d.f.repos.ibRunRepo.get(d.runId))!
/** Whether the run's next send turn goes at once. */
export async function turnFree(f: Fakes, runId: number): Promise<boolean> {
  const turn = takeSendTurn(f.repos.ibDayLogRepo, runId)
  const free = await Promise.race([turn.wait().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 200))])
  turn.done()
  return free
}
/** A 2-for-1 split dated today, recorded after the 04:30 orders, with the stored closes put on its basis. */
export async function record(f: Fakes): Promise<void> {
  await f.repos.priceSplitRepo.recordGroup('TQQQ', [{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }], [], '2026-12-04')
  for (const s of f.priceSplits) s.recordedAtMs ??= nyInstant(IB_TODAY, '05:00') * 1000
}
