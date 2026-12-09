import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedOf } from './ib-assumed-fixture'
import { WED, WED_AM, assumedHttp } from './ib-assumed-http-fixture'
import { nyNow } from './ny-now-fixture'

export const CHATS = ['42', '43']

/**
 * 100 shares booked; Monday and Tuesday are assumed days (Monday's close fills the buy of 12, Tuesday's fills nothing); it is Wednesday morning
 * and the plan of the day has a stored reference price. `deps` is what a domain function reads with, on the same clock.
 */
export async function undoSetup(over: Parameters<typeof assumedHttp>[1] = { allowedChatIds: CHATS }) {
  const s = await assumedHttp(WED_AM, over)
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: WED, price: 320_000n, source: 'premarket' })
  const deps = { repos: s.f.repos, now: nyNow(WED, '10:00') }
  const run = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
  const cycleId = () => s.f.ib.cycles.at(-1)!.id
  return {
    s, deps, run,
    /** The newest settle record of the latest cycle. */
    record: async () => (await s.f.repos.ibSettleRepo.latestForCycle(s.runId, cycleId()))!,
    undo: (id: number) => s.req('DELETE', `/api/ib/runs/${s.runId}/settles/${id}`),
    assumedDays: async () => assumedOf(await s.partsAt(WED)).days.map((d) => [d.date, d.flag]),
  }
}
export type UndoSetup = Awaited<ReturnType<typeof undoSetup>>
