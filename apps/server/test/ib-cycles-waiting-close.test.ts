import { describe, test, expect } from 'bun:test'
import { ensureCycle, waitingClose } from '../src/domain/ib/cycles'
import { A_DAY, A_NEXT, A_TICKER, assumedRun, assumedSetup, latestCycle, order } from './ib-assumed-fixture'
import { candlesKit } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

const THU = '2026-12-03'

/** Cycle 1 from 2026-12-01 holds 10 shares bought at $30.00; the orders of 12-07 are sent and no close of that day is stored. */
async function holdingTen() {
  const s = await assumedSetup()
  await s.fill('buy', 10, 300_000n, '2026-12-01')
  const get = async () => (await s.f.repos.ibRunRepo.get(s.runId))!
  const ensure = async (target: string) => ensureCycle(await get(), s.f.repos, target)
  const closeAt = async (target: string) => {
    const p = await s.partsAt(target)
    return waitingClose(p, latestCycle(p), A_NEXT)
  }
  return { ...s, get, ensure, closeAt }
}

describe('waitingClose', () => {
  test('the not-counted-yet day alone: that day', async () => {
    const s = await holdingTen()
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 295_000n, 2), order('sell', 'limit', 'take-profit', 340_000n, 10)])
    await s.fill('sell', 10, 340_000n, A_DAY, 'take-profit')
    expect(await s.closeAt(A_NEXT)).toBe(A_DAY)
    const r = await s.ensure(A_NEXT)
    expect(r).toMatchObject({ waiting: true, waitingClose: A_DAY })
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('an early take-profit dated on that day: that day', async () => {
    const f = makeFakes()
    const runId = await assumedRun(f)
    const k = candlesKit(f, runId, A_TICKER)
    await k.fill('buy', 10, 300_000n, '2026-12-01')
    await k.sentAt(A_DAY, '04:30', [order('sell', 'limit', 'take-profit', 340_000n, 10)])
    k.candle(A_DAY, '10:00', 'regular', 341_000n)
    const p = await k.partsAt(A_NEXT)
    expect(waitingClose(p, latestCycle(p), A_NEXT)).toBe(A_DAY)
    const r = await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, A_NEXT)
    expect(r).toMatchObject({ waiting: true, waitingClose: A_DAY })
  })

  test('an unanswered split before the end morning, or an open assumed day: null, also mixed with the close', async () => {
    // The 10 shares become 20 by a split assumed from 12-03; the orders of 12-07 sell them and no close of that day is stored.
    const split = await holdingTen()
    await split.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: THU, numerator: 2, denominator: 1 }, [])
    await split.sent(A_DAY, [order('sell', 'loc', 'quarter', 155_000n, 20)])
    await split.fill('sell', 20, 160_000n, A_DAY)
    expect(await split.closeAt(A_NEXT)).toBeNull()
    expect(await split.ensure(A_NEXT)).toMatchObject({ waiting: true, waitingClose: null })

    // A flagged day (sent, no close) before the end morning, with the not-counted-yet day after it.
    const open = await holdingTen()
    await open.sent(THU, [order('buy', 'loc', 'main', 295_000n, 2)])
    await open.sent(A_DAY, [order('buy', 'loc', 'main', 295_000n, 2), order('sell', 'limit', 'take-profit', 340_000n, 10)])
    await open.fill('sell', 10, 340_000n, A_DAY, 'take-profit')
    const p = await open.partsAt(A_NEXT)
    expect(p.plans.map((x) => x.tradeDate)).toContain(THU)
    expect(await open.closeAt(A_NEXT)).toBeNull()
    expect(await open.ensure(A_NEXT)).toMatchObject({ waiting: true, waitingClose: null })
  })

  test('a cycle not waiting: ensureCycle answers waitingClose null', async () => {
    const s = await holdingTen()
    expect(await s.ensure(A_NEXT)).toMatchObject({ waiting: false, waitingClose: null })
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 295_000n, 2), order('sell', 'limit', 'take-profit', 340_000n, 10)])
    await s.fill('sell', 10, 340_000n, A_DAY, 'take-profit')
    await s.close(A_DAY, 341_000n, 345_000n)
    expect(await s.closeAt(A_NEXT)).toBeNull()
  })
})
