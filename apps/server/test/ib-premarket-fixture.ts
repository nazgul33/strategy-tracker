import type { ISODate } from '@st/core'
import { logRow } from '../src/domain/ib/day-log'
import { nyNowOf } from '../src/domain/ib/order-day'
import { readDay } from '../src/domain/ib/plan-input'
import type { IbLogKind } from '../src/domain/ib/repo-types'
import { orderDayPlan } from '../src/domain/ib/day-change'
import { planFor, sentAgainst } from '../src/domain/ib/view'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { IB_PREV, IB_TODAY, ibDaySetup, priceOfToday, seedCloses } from './ib-day-fixture'
import { insertLogRow } from './ib-plan-fixture'

/**
 * A run on TQQQ since IB_PREV (close 100_000n stored) and a New York clock the test sets (winter: New York is UTC-5). The pre-market fetch
 * answers `price.value` per call; the 04:00 candle is stored by `candle`. A first buy sized on 100_000n has main 110_000n, on 101_000n 111_100n.
 */
export async function premarketSetup() {
  const clock = { now: new Date(`${IB_TODAY}T09:30:00Z`) }
  const price: { value: bigint | null | 'throw' } = { value: null }
  const preCalls: [string, string][] = []
  const fetchPriceOfToday = async (tk: string, d: string) => {
    preCalls.push([tk, d])
    if (price.value === 'throw') throw new Error('pre-market down')
    return price.value === null ? null : priceOfToday(price.value, d)
  }
  const base = await ibDaySetup({ now: () => clock.now, fetchPriceOfToday }, { premarket: 'absent' })
  const { f, deps, runId, sent } = base
  await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  const at = (hhmm: string, date: string = IB_TODAY): void => { clock.now = new Date(`${date}T${hhmm}:00-05:00`) }
  const pass = (hhmm: string, last = false) => { at(hhmm); return runIbMorning(deps, { kind: last ? 'retry' : 'early' }) }
  const candle = (close: bigint, date: string = IB_TODAY, ticker = 'TQQQ'): void => {
    const startAt = Date.parse(`${date}T09:00:00Z`) / 1000
    f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: date, session: 'pre', open: close, high: close, low: close, close, volume: 0n, ticker, barSize: '30m' })
  }
  const kinds = (id: number = runId): IbLogKind[] => f.ib.logs.filter((l) => l.runId === id && l.tradeDate === IB_TODAY).map((l) => l.kind)
  const sentNow = async (id: number = runId): Promise<'none' | 'same' | 'differs'> => {
    const read = await orderDayPlan((await f.repos.ibRunRepo.get(id))!, { repos: f.repos, now: nyNowOf(deps) })
    return sentAgainst(read.parts, read.plan)
  }
  return { f, deps, runId, sent, preCalls, price, clock, at, pass, candle, kinds, sentNow, day: IB_TODAY as ISODate }
}

/**
 * A `morning` row of today for the run, written at `hhmm`, with the orders of the plan worked out from the last close: orders the owner holds
 * while no price of the day is stored, as they were sent before a day needed one. Nothing is sent to a chat.
 */
export async function sentOnLastClose(s: Pick<Awaited<ReturnType<typeof premarketSetup>>, 'f'>, runId: number, hhmm = '04:30'): Promise<void> {
  const run = (await s.f.repos.ibRunRepo.get(runId))!
  const { parts, cycle, morning, days } = await readDay(s.f.repos, run, IB_TODAY)
  const plan = planFor(parts, cycle, morning, {
    storedRef: null, date: IB_TODAY, expectedSplit: null, splitBlock: null, assumed: { days, on: IB_TODAY }, lastCloseStands: true,
  })
  await insertLogRow(s.f.repos, logRow('morning', run.id, cycle.seq, plan, nyInstant(IB_TODAY, hhmm)))
}

/** The state of the newest log row of the run's day, parsed. */
export function lastState(f: Awaited<ReturnType<typeof premarketSetup>>['f'], runId: number): { provisional: boolean } {
  const rows = f.ib.logs.filter((l) => l.runId === runId && l.tradeDate === IB_TODAY)
  return JSON.parse(rows[rows.length - 1]!.stateJson)
}
