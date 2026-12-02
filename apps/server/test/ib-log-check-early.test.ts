import { describe, expect, it } from 'bun:test'
import { checkLog } from '../src/domain/ib/log-check'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { A_START, A_TICKER, DAY_ORDERS, assumedOf, assumedRun } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

const WED = '2026-12-09'
const THU = '2026-12-10'
const FRI = '2026-12-11'
const REACHED = 363_000n

/** Wednesday's take-profit was reached after the close (not counted yet) and Thursday's, the order day, at 10:00: two early days. */
async function setup() {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, A_START)
  await k.sentAt(WED, '04:30', DAY_ORDERS)
  k.candle(WED, '17:30', 'post', REACHED)
  await k.sentAt(THU, '04:30', [DAY_ORDERS[0]!, { ...DAY_ORDERS[3]!, shares: 20 }])
  k.candle(THU, '10:00', 'regular', REACHED)
  return { parts: await k.partsAt(THU) }
}

const rowOf = (tradeDate: string): IbDayLogRow =>
  ({ id: 1, runId: 1, tradeDate, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3, createdAt: '2026-12-09 14:30:00' })

describe('checkLog keeps of the early days only those dated before the logged day', () => {
  it('both days are early for a reader of the order day', async () => {
    const { parts } = await setup()
    expect(assumedOf(parts).early.map((e) => [e.date, e.why])).toEqual([[WED, 'assumed'], [THU, 'assumed']])
  })

  it('a row checked on a later day: the early days before it stay, the ones on or after it go', async () => {
    const { parts } = await setup()
    const early = (day: string) => checkLog(rowOf(day), parts, null).now.early.map((e) => e.date)
    expect(early(WED)).toEqual([])
    expect(early(THU)).toEqual([WED])
    expect(early(FRI)).toEqual([WED, THU])
  })

  it('the day not counted yet follows the same rule', async () => {
    const { parts } = await setup()
    expect(assumedOf(parts).notCountedYet).toBe(WED)
    expect(checkLog(rowOf(WED), parts, null).now.notCountedYet).toBeNull()
    expect(checkLog(rowOf(THU), parts, null).now.notCountedYet).toBe(WED)
  })
})
