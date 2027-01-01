import { describe, expect, test } from 'bun:test'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { DAY_ORDERS } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY } from './ib-day-fixture'
import { holdingDay, insertLimitOnly, insertSentDay, stateOfDay } from './ib-plan-fixture'

describe('the sent-day helpers', () => {
  test('insertSentDay writes what the morning writes, a raw text included', async () => {
    const { f, runId } = await holdingDay()
    const id = await insertSentDay(f.repos, { runId, tradeDate: IB_PREV, orders: DAY_ORDERS })
    expect(await f.repos.ibDayLogRepo.get(runId, id)).toMatchObject({ kind: 'morning', parts: 'both', tradeDate: IB_PREV })
    expect(f.ib.plans.map((p) => [p.part, ordersOf(p.ordersJson)!.length])).toEqual([['limit', 1], ['close', 3]])
    await insertSentDay(f.repos, { runId, tradeDate: '2026-12-04', orders: 'not json' })
    expect((await f.repos.ibDayPlanRepo.full(runId, '2026-12-04')).map((p) => p.ordersJson)).toEqual(['[]', 'not json'])
    await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [DAY_ORDERS[3]!] })
    expect((await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)).map((p) => p.part)).toEqual(['limit'])
  })

  test('a given state is stored in the part and in the row; without one both hold the cycle number', async () => {
    const { f, runId, run, plans } = await holdingDay()
    const state = await stateOfDay(run, plans)
    expect(state).toMatchObject({ cycleSeq: 1, date: IB_TODAY })
    const id = await insertLimitOnly(f.repos, { runId, tradeDate: IB_TODAY, limit: [DAY_ORDERS[3]!], state })
    expect(JSON.parse((await f.repos.ibDayLogRepo.get(runId, id))!.stateJson)).toEqual(state)
    expect((await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)).map((p) => JSON.parse(p.stateJson))).toEqual([state])
    const plain = await insertSentDay(f.repos, { runId, tradeDate: IB_PREV, orders: DAY_ORDERS })
    expect((await f.repos.ibDayLogRepo.get(runId, plain))!.stateJson).toBe('{"cycleSeq":1}')
    expect((await f.repos.ibDayPlanRepo.full(runId, IB_PREV)).map((p) => [p.cycleSeq, p.stateJson])).toEqual([[1, '{"cycleSeq":1}'], [1, '{"cycleSeq":1}']])
  })

  test('a day that has its parts is not written again', async () => {
    const { f, runId } = await holdingDay()
    await insertSentDay(f.repos, { runId, tradeDate: IB_PREV, orders: DAY_ORDERS })
    await expect(insertSentDay(f.repos, { runId, tradeDate: IB_PREV, orders: DAY_ORDERS })).rejects.toThrow('has its parts')
    expect([f.ib.logs.length, f.ib.plans.length]).toEqual([1, 2])
  })
})
