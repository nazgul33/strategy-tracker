import { beforeEach, expect, test } from 'bun:test'
import { fixDay } from '../src/domain/ib/fix-day'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { takeSendTurn } from '../src/domain/send-turns'
import { runIbMorning } from '../src/pipeline/ib-day'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { sendWaitingOrders } from '../src/wire/ib-waiting-send'
import { IB_TODAY, silence } from './ib-day-fixture'
import { fixedDay, holdingDay } from './ib-plan-fixture'

const AT = nyInstant(IB_TODAY, '04:30')

let day: Awaited<ReturnType<typeof holdingDay>>
beforeEach(async () => { day = await holdingDay() })

test('both parts and the message row are written in one go', async () => {
  const { f, runId, plans } = day
  const r = await fixDay(runId, IB_TODAY, () => 'en', plans)
  expect(r.outcome).toBe('fixed')
  const parts = await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)
  expect(parts.map((p) => [p.part, ordersOf(p.ordersJson)!.length])).toEqual([['limit', 1], ['close', 7]])
  expect(ordersOf(parts[0]!.ordersJson)![0]).toMatchObject({ kind: 'take-profit', type: 'limit', price: 115_000n, shares: 8 })
  expect(parts.every((p) => p.cycleSeq === 1 && p.fixedAt === AT && p.price!.price === 101_000n)).toBe(true)
  expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'morning', parts: 'both', delivery: 'pending' })
})

test('two fixes of one day at once write one set of parts and one message row', async () => {
  const { f, runId, plans } = day
  const out = await Promise.all([fixDay(runId, IB_TODAY, () => 'en', plans), fixDay(runId, IB_TODAY, () => 'en', plans)])
  expect(out.map((r) => r.outcome).sort()).toEqual(['already', 'fixed'])
  expect(f.ib.plans).toHaveLength(2)
  expect(f.ib.logs).toHaveLength(1)
})

test('a write that finds the day already written answers already and takes no step after it', async () => {
  const { f, runId, plans } = day
  await f.repos.ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' })
  // A writer in another process wins between the parts check and the write.
  f.repos.ibDayPlanRepo.fix = async () => null
  expect(await fixDay(runId, IB_TODAY, () => 'en', plans)).toEqual({ outcome: 'already' })
  expect(f.ib.logs).toEqual([])
  expect(await f.repos.ibHoldRepo.listForRun(runId)).toHaveLength(1)
  // A turn taken and never done would hold this one back.
  const turn = takeSendTurn(f.repos.ibDayLogRepo, runId)
  expect(await Promise.race([turn.wait().then(() => 'free'), new Promise((r) => setTimeout(() => r('held'), 50))])).toBe('free')
  turn.done()
})

test('a pass and the waiting orders sender on one day write one set of parts and send one message', async () => {
  const { f, run, deps, after, sent } = day
  const restore = silence()
  try {
    await Promise.all([runIbMorning(deps, { kind: 'early' }), sendWaitingOrders(after, 'TQQQ', [run], 'a recorded split')])
  } finally {
    restore()
  }
  expect(f.ib.plans.map((p) => p.part)).toEqual(['limit', 'close'])
  expect(f.ib.logs.filter((l) => l.kind === 'morning' || l.kind === 'resend')).toHaveLength(1)
  expect(sent.filter((t) => t.includes('Infinite Buying orders for'))).toHaveLength(1)
})

test('a day with nothing held has an empty limit part', async () => {
  const { f, runId } = await fixedDay({ held: false })
  const [limit, close] = await f.repos.ibDayPlanRepo.full(runId, IB_TODAY)
  expect(limit!.ordersJson).toBe('[]')
  expect(ordersOf(close!.ordersJson)![0]).toMatchObject({ kind: 'main', price: 111_100n, shares: 9 })
})

test('the day hold is lifted by the fix, and stays when the plan is blocked', async () => {
  const { f, runId, plans } = day
  const noPrice = await holdingDay({ premarket: null })
  const hold = { fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' as const }
  await f.repos.ibHoldRepo.insert({ ...hold, runId })
  await noPrice.f.repos.ibHoldRepo.insert({ ...hold, runId: noPrice.runId })
  expect((await fixDay(runId, IB_TODAY, () => 'en', plans)).outcome).toBe('fixed')
  expect(await f.repos.ibHoldRepo.listForRun(runId)).toEqual([])
  const b = await fixDay(noPrice.runId, IB_TODAY, () => 'en', noPrice.plans)
  expect(b).toMatchObject({ outcome: 'blocked', plan: { blocked: 'no-price' } })
  expect(await noPrice.f.repos.ibHoldRepo.listForRun(noPrice.runId)).toHaveLength(1)
  expect(noPrice.f.ib.plans).toEqual([])
})

test('a cancelled day and a paused run are not fixed', async () => {
  const { f, runId, plans } = day
  const other = await holdingDay()
  await f.repos.ibDayCancelRepo.put(runId, IB_TODAY, { cause: 'split', splitOn: IB_TODAY })
  expect((await fixDay(runId, IB_TODAY, () => 'en', plans)).outcome).toBe('cancelled')
  await other.f.repos.ibRunRepo.updateStatus(other.runId, 'paused', null)
  expect((await fixDay(other.runId, IB_TODAY, () => 'en', other.plans)).outcome).toBe('inactive')
  expect([f.ib.plans, other.f.ib.plans, f.ib.logs]).toEqual([[], [], []])
})

test('a split pending on the ticker blocks the fix', async () => {
  const { f, runId, plans } = day
  await f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false }])
  expect(await fixDay(runId, IB_TODAY, () => 'en', plans)).toMatchObject({ outcome: 'blocked', plan: { blocked: 'split-pending' } })
  expect(f.ib.plans).toEqual([])
})

test('a throw after the write leaves the row undelivered and the parts in place', async () => {
  const { f, runId, plans } = day
  f.repos.ibHoldRepo.removeDayHold = async () => { throw new Error('down') }
  await expect(fixDay(runId, IB_TODAY, () => 'en', plans)).rejects.toThrow('down')
  expect(f.ib.logs.at(-1)!.delivery).toBe('none')
  expect(f.ib.plans).toHaveLength(2)
})
