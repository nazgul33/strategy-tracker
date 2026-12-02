import { notifyIbTakeProfit } from '../src/wire/ib-take-profit-notice'
import { A_START, A_TICKER, assumedRun, order } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { setup as setupDay } from './vr-day-fixture'

/** The day itself: a Wednesday, with the run's first cycle open since 2026-12-01. */
export const WED = '2026-12-09'
export const THU = '2026-12-10'
export const TP_PRICE = 521_000n
/** A high that reaches the take-profit price. */
export const REACHED = 523_000n
export const ORDERS = [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'limit', 'take-profit', TP_PRICE, 10)]

/** The run's name and ticker as the lines name them: `Tq (TQQQ)`. */
export const ASSUMED_LINE = (time: string, session: string) =>
  `Tq (TQQQ): the take-profit price $52.10 was reached in the half hour from ${time} New York (${session}). 10 shares are assumed sold at $52.10. If it filled otherwise, type the fill on the run's page. If it did not fill, use "Edit and book" there once the day's close is counted.`
export const SETTLED_LINE = (time: string, session: string, date = WED) =>
  `Tq (TQQQ): the take-profit price $52.10 was reached in the half hour from ${time} New York (${session}), but ${date} is already settled, so nothing is assumed. If the order filled, book it on the run's page.`

/** An IB run with a holding of 100 shares and today's orders sent at 04:30; the job's clock (`at`) starts at 10:33 on `WED`. */
export async function setup() {
  const day = await setupDay({}, { vr: null })
  const runId = await assumedRun(day.f)
  const k = candlesKit(day.f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, A_START)
  const clock = { now: new Date(nyAt(WED, '10:33') * 1000) }
  day.deps.now = () => clock.now
  const at = (hhmm: string, date = WED) => { clock.now = new Date(nyAt(date, hhmm) * 1000) }
  const step = () => notifyIbTakeProfit(day.deps)
  const marked = (date = WED) => day.f.repos.ibDayNoticeRepo.has(runId, date, 'take-profit')
  const withOrders = async () => { await k.sentAt(WED, '04:30', ORDERS) }
  // `sent` is the texts sent to the chat (the day fixture's), not the kit's writer of log rows: `sentAt` is.
  return { ...k, ...day, runId, clock, at, step, marked, withOrders }
}
export type Setup = Awaited<ReturnType<typeof setup>>
