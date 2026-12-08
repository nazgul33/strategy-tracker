import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { FRI, WED_AM, assumedHttp, fillBody } from './ib-assumed-http-fixture'

/** What the one-step sell-out's warning lists: the buys of Friday (2 sh) and Monday (3 sh), as the assumed days book them. */
export const BOOK = [
  { date: FRI, fills: [{ side: 'buy', kind: 'main', shares: 2, price: '310000' }] },
  { date: A_DAY, fills: [{ side: 'buy', kind: 'main', shares: 3, price: '310000' }] },
]

/** A sell of 10 on 12-08: 5 shares are booked and two assumed buys hold the other 5, so it empties the run only with them. */
export const sellOut = (extra: Record<string, unknown> = {}) => ({ ...fillBody('sell', 10, '34', A_NEXT, 'quarter'), ...extra })

/** 5 shares booked on 12-01; Friday's close fills a buy of 2 and Monday's a buy of 3 (both assumed, none booked). Wednesday morning: 12-08 sent nothing. */
export async function twoBuyDays(nowIso = WED_AM) {
  const s = await assumedHttp(nowIso)
  await s.hold(5)
  await s.sent(FRI, [order('buy', 'loc', 'main', 314_000n, 2)])
  await s.close(FRI, 310_000n)
  await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 3)])
  await s.close(A_DAY, 310_000n)
  return s
}
export type TwoBuyDays = Awaited<ReturnType<typeof twoBuyDays>>
