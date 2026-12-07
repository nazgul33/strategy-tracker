import { defaultIbSettings, type IbOrder } from '@st/strategies/infinite-buying'
import { nyNowOf } from '../src/domain/ib/order-day'
import { logIbPlan } from '../src/domain/ib/resend'
import { resendAfterCandles } from '../src/wire/ib-after-candles'
import { A_COST_PPM, A_START, A_TICKER, DAY_ORDERS, assumedRun } from './ib-assumed-fixture'
import { candlesKit, nyAt, stamp } from './ib-candles-fixture'
import { setup as setupDay } from './vr-day-fixture'

/** A second run on the ticker, with the first one's settings and its own name: its id. */
export const secondRun = (f: Parameters<typeof assumedRun>[0]): Promise<number> =>
  f.repos.ibRunRepo.create({ ...defaultIbSettings(A_TICKER, 1_000_000), splits: 20, ticker: A_TICKER, name: 'T2', costPpm: A_COST_PPM, startDate: A_START })

/** Yesterday, the day whose candles arrive late, and today, the order day. */
export const TUE = '2026-12-08'
export const WED = '2026-12-09'
export const TP_PRICE = 362_000n
/** A high that reaches the take-profit price of `DAY_ORDERS`. */
export const REACHED = 363_000n

/**
 * An IB run holding 100 shares since 2026-12-01 whose orders of Tuesday (`tuesday`, `DAY_ORDERS` by default: a take-profit sale of 75 at 36.20)
 * were sent at 04:30 and whose close is stored (31.02, high 31.80: the main buy fills, the sale is not reached and no candle is stored, so
 * it is uncertain). The clock is 10:33 on Wednesday, with the day's pre-market reference price stored unless `ref` is false.
 * `sendMorning` logs Wednesday's plan as the orders sent at 04:30 (its message is not sent: `messages` stays empty); `step` is the step under test.
 */
export async function setup(o: { tuesday?: IbOrder[]; ref?: boolean } = {}) {
  const day = await setupDay({}, { vr: null })
  const { f } = day
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, A_START)
  await k.close(TUE, 310_200n, 318_000n)
  await k.sentAt(TUE, '04:30', o.tuesday ?? DAY_ORDERS)
  if (o.ref !== false) await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: WED, price: 310_000n, source: 'premarket' })
  const clock = { now: new Date(nyAt(WED, '10:33') * 1000) }
  day.deps.now = () => clock.now
  // the messages as the chat gets them, with the buttons under them (the day fixture's `sent` keeps the texts only)
  const messages: { chatId: string; text: string; extra?: Record<string, unknown> }[] = []
  day.deps.send = async (chatId, text, extra) => { messages.push({ chatId, text, extra }) }
  const at = (hhmm: string, date = WED) => { clock.now = new Date(nyAt(date, hhmm) * 1000) }

  const sendMorning = async () => {
    const run = (await f.repos.ibRunRepo.get(runId))!
    const logged = await logIbPlan(run, 'en', { repos: f.repos, now: nyNowOf(day.deps) })
    if (logged === 'blocked') throw new Error('the plan is blocked')
    logged.turn.done()
    const row = f.ib.logs.find((r) => r.id === logged.logId)!
    row.kind = 'morning'
    row.createdAt = stamp(nyAt(WED, '04:30'))
    return logged
  }
  const step = (gained: Record<string, string[]> = { [A_TICKER]: [TUE] }, current?: () => boolean) => resendAfterCandles(day.deps, gained, current)
  const rows = () => f.ib.logs.filter((r) => r.runId === runId).map((r) => [r.kind, r.tradeDate])
  return { ...k, ...day, runId, clock, at, messages, sendMorning, step, rows }
}
export type Setup = Awaited<ReturnType<typeof setup>>
