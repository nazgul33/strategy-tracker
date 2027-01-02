import { prevTradingDay } from '@st/calendar'
import { emptyState, type ISODate } from '@st/core'
import { DEFAULT_MR_PARAMS } from '@st/strategies'
import { answerSplit, findSplitRun, type SplitAnswerInput } from '../src/domain/run-split-answer'
import { todayEt } from '../src/domain/ny-time'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import type { DayDeps } from '../src/pipeline/day'
import { sendMrToday } from '../src/pipeline/mr-send-today'
import { openSplitEvents } from '../src/wire/split-events'
import { resumeRun } from '../src/wire/run-resume'
import { PREV, TODAY, splitWorld } from './split-open-fixture'

export { PREV, PREV2, TODAY, TOMORROW } from './split-open-fixture'

/** The instant of a New York wall time (winter: UTC-5). */
export const nyAt = (time: string, day: ISODate = TODAY) => new Date(`${day}T${time}:00-05:00`)
/** The close of PREV in the terms before a 2-for-1. */
export const OLD = 620_000n
/** The same close in the terms after it, as the provider reports it once it has recorded the split. */
export const NEW = 310_000n
/** The two morning rows: `BUY LOC 14 @ 61.20` and `SELL LOC 30 @ 66.00`. */
export const ROWS = [
  { kind: 'buy_loc', bucketIdx: 1, shares: 14, limitPrice: 612_000n },
  { kind: 'sell_loc', bucketIdx: 0, shares: 30, limitPrice: 660_000n },
] as const

/**
 * One TQQQ mean reversion run at 10:45 New York of TODAY: one bucket of `shares` bought at 60.00, its target sell 10% above (66.00, and 33.00
 * after a 2-for-1), the close of PREV stored, and the two morning rows dated `rows`. The provider answers `market.close` for the last close.
 */
export async function mrSplit(o: { rows?: 'today' | 'yesterday' | 'none'; shares?: number; time?: string } = {}) {
  const shares = o.shares ?? 30
  const w = splitWorld()
  const id = await w.repos.runRepo.create({
    strategyKey: 'mean-reversion', ticker: 'TQQQ', name: 'm', poolCents: 1_000_000, costPpm: 0, sellGapPpm: 100_000,
  })
  const state = { ...emptyState(10), cashCents: 900_000 }
  if (shares > 0) {
    state.buckets[0] = { index: 0, state: 'held', shares, buyPrice: 600_000n, buyFeeCents: 0, filledOn: '2027-02-05' }
    await w.repos.fillRepo.insert({ runId: id, bucketIdx: 0, side: 'buy', ticker: 'TQQQ', shares, price: 600_000n, fee: 0, filledOn: '2027-02-05', source: 'manual' })
  }
  w.f.states.set(id, state)
  w.close(PREV, OLD)
  const rows = o.rows ?? 'today'
  if (rows !== 'none') {
    const tradeDate = rows === 'today' ? TODAY : PREV
    await w.repos.orderRepo.insertMany(ROWS.map((r) => ({ ...r, runId: id, tradeDate, status: 'open' as const })))
  }

  const clock = { at: nyAt(o.time ?? '10:45') }
  const market = { close: OLD }
  const sent: string[] = []
  const deps: DayDeps = {
    today: () => todayEt(clock.at),
    now: () => clock.at,
    fetchLastClose: async () => ({ date: prevTradingDay(todayEt(clock.at)), close: market.close }),
    crossCheck: async () => ({ agree: true }),
    send: async (_chat, text) => { sent.push(text) },
    allowedChatIds: ['42'],
    repos: w.repos,
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
  }

  // The fake stamps every answer at a fixed instant; here an answer is given at the test's clock.
  const insertAnswer = w.repos.runSplitRepo.insert
  w.repos.runSplitRepo.insert = async (...args) => {
    const answerId = await insertAnswer(...args)
    w.f.runSplits.answers.find((a) => a.id === answerId)!.createdAtMs = clock.at.getTime()
    return answerId
  }

  const run = () => w.f.runs.find((r) => r.id === id)!
  const orders = () => w.f.orders.filter((x) => x.runId === id)
  const rowStates = () => orders().map((x) => [x.status, x.cancelReason])
  const openOf = (kind: 'buy_loc' | 'sell_loc') => orders().filter((x) => x.status === 'open' && x.kind === kind).map((x) => [x.shares, x.limitPrice])
  const events = () => w.repos.splitEventRepo.listForRun(id)
  const pass = () => openSplitEvents(pauseDepsOf(deps), 'TQQQ')
  const ref = async () => (await findSplitRun(w.repos, id))!
  const answer = async (input: Partial<SplitAnswerInput> & Pick<SplitAnswerInput, 'kind'>) => answerSplit(
    w.repos, await ref(), { effectiveOn: TODAY, sharesBefore: shares, ...input }, deps.today(), Math.floor(clock.at.getTime() / 1000),
  )
  /** `owed`: as after an answer with figures. */
  const send = (owed?: boolean) => sendMrToday(deps, id, owed)
  const resume = () => resumeRun({ ...pauseDepsOf(deps), splitHooks: { look: async () => {}, sendToday: (_runId, owed) => send(owed) } }, id)
  const fill = (side: 'buy' | 'sell', qty: number, price: bigint, filledOn: ISODate) => (
    w.repos.fillRepo.insert({ runId: id, bucketIdx: 0, side, ticker: 'TQQQ', shares: qty, price, fee: 0, filledOn, source: 'manual' })
  )
  const waiting = (side: 'buy' | 'sell', qty: number, price: bigint, filledOn: ISODate) => (
    w.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side, ticker: 'TQQQ', shares: qty, price, fee: null, filledOn, status: 'pending' })
  )

  return { w, deps, clock, market, sent, id, run, orders, rowStates, openOf, events, pass, ref, answer, send, resume, fill, waiting }
}
export type MrSplit = Awaited<ReturnType<typeof mrSplit>>
