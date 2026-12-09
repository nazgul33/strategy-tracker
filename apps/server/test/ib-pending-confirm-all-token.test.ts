import { describe, expect, test } from 'bun:test'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { confirmSetup, WED } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
const HEX12 = /^[0-9a-f]{12}$/

/** 10 shares and a buy row of 2 on 12-03 that ends nothing; the sell row of 12 on 12-08 sells every share once the buy is booked and ends the cycle. */
async function twoDays() {
  const t = await confirmSetup()
  await t.fill('buy', 10, 315_000n, A_START)
  await t.sent(THU, [BUY_2])
  await t.close(THU, 310_000n)
  await t.sent(FRI, [order('buy', 'loc', 'main', 290_000n, 2)])
  await t.close(FRI, 310_000n)
  await t.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
  await t.close(A_DAY, 310_000n)
  await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 12)])
  await t.close(A_NEXT, 340_000n)
  const buy = await t.pending({ side: 'buy', shares: 2, price: 310_000n, filledOn: THU, orderPrice: 320_000n })
  const sell = await t.pending({ side: 'sell', shares: 12, price: 340_000n, filledOn: A_NEXT }, false)
  return { t, buy, sell }
}

/** Cycle 1 sold out on 12-07 (row), cycle 2's buy on 12-08 and its sell-out on 12-09, the clock on 12-10. */
async function threeRows() {
  const t = await confirmSetup()
  await t.fill('buy', 10, 300_000n, A_START)
  await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
  await t.close(A_DAY, 340_000n)
  await t.sent(A_NEXT, [order('buy', 'loc', 'main', 310_000n, 10)], { cycleSeq: 2 })
  await t.close(A_NEXT, 300_000n)
  await t.sent(WED, [order('sell', 'moc', 'quarter', null, 10)], { cycleSeq: 2 })
  await t.close(WED, 340_000n)
  const ids = [
    await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: A_DAY }),
    await t.pending({ side: 'buy', shares: 10, price: 300_000n, filledOn: A_NEXT, orderPrice: 310_000n }, false),
    await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: WED }, false),
  ]
  const deps = { repos: t.f.repos, now: nyNow('2026-12-10', '10:00') }
  return { t, ids, deps }
}

describe('"Confirm all" and the end token', () => {
  test('a token is accepted only on acceptCycleEndOn: without it the press stops at the end as before', async () => {
    const { t, sell } = await twoDays()
    const first = await confirmAllIbPending(t.run, t.deps)
    expect(first.cycleEnds).toMatchObject({ date: A_NEXT, endsOn: WED, seq: 1, leaves: [] })
    const token = first.cycleEnds!.token
    expect(token).toMatch(HEX12)
    const before = await t.snapshot()

    const noDay = await confirmAllIbPending(t.run, t.deps, { acceptCycleEnd: token })
    expect(noDay).toMatchObject({ confirmed: 0, cycleEnds: { date: A_NEXT, token } })
    const otherDay = await confirmAllIbPending(t.run, t.deps, { acceptCycleEnd: token, acceptCycleEndOn: A_DAY })
    expect(otherDay).toMatchObject({ confirmed: 0, cycleEnds: { date: A_NEXT, token } })
    expect(await t.snapshot()).toEqual(before)

    const named = await confirmAllIbPending(t.run, t.deps, { acceptCycleEnd: token, acceptCycleEndOn: A_NEXT })
    expect(named).toMatchObject({ confirmed: 1, cycleEnds: null })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, sell))!.status).toBe('confirmed')
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('an earlier day that now ends the cycle stops the press with its own cycleEnds, the named day untouched', async () => {
    const { t, ids, deps } = await threeRows()
    const asked = await confirmAllIbPending(t.run, deps)
    expect(asked.cycleEnds).toMatchObject({ date: A_DAY, endsOn: A_NEXT, seq: 1 })
    const named = await confirmAllIbPending(t.run, deps, { acceptCycleEnd: asked.cycleEnds!.token, acceptCycleEndOn: WED })
    expect(named).toMatchObject({ confirmed: 0, cycleEnds: { date: A_DAY, endsOn: A_NEXT, seq: 1, token: asked.cycleEnds!.token } })
    for (const id of ids) expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('pending')
    expect(t.f.ib.cycles).toHaveLength(1)
    expect(t.f.ib.settles).toEqual([])
  })

  test('a changed end on the named day stops with the new cycleEnds and token; nothing of that day is booked', async () => {
    const { t, sell } = await twoDays()
    const first = await confirmAllIbPending(t.run, t.deps)
    const token = first.cycleEnds!.token
    // A buy and a sell of 2 typed on 12-04 settle that day: the end books one day fewer, with the same shares.
    await t.fill('buy', 2, 310_000n, FRI)
    await t.fill('sell', 2, 310_000n, FRI, 'quarter')
    const before = await t.snapshot()
    const res = await confirmAllIbPending(t.run, t.deps, { acceptCycleEnd: token, acceptCycleEndOn: A_NEXT })
    expect(res).toMatchObject({ confirmed: 0, cycleEnds: { date: A_NEXT, endsOn: WED, seq: 1, book: [{ date: A_DAY, fills: [] }] } })
    expect(res.cycleEnds!.token).toMatch(HEX12)
    expect(res.cycleEnds!.token).not.toBe(token)
    expect(await t.snapshot()).toEqual(before)
    expect((await t.f.repos.ibPendingRepo.get(t.runId, sell))!.status).toBe('pending')

    const again = await confirmAllIbPending(t.run, t.deps, { acceptCycleEnd: res.cycleEnds!.token, acceptCycleEndOn: A_NEXT })
    expect(again).toMatchObject({ confirmed: 1, cycleEnds: null })
  })

  test('after the accepted end a later day that ends the next cycle stops the press again', async () => {
    const { t, ids, deps } = await threeRows()
    const asked = await confirmAllIbPending(t.run, deps)
    const second = await confirmAllIbPending(t.run, deps, { acceptCycleEnd: asked.cycleEnds!.token, acceptCycleEndOn: A_DAY })
    expect(second).toMatchObject({ confirmed: 2, refused: [], cycleEnds: { date: WED, endsOn: '2026-12-10', seq: 2 }, cycleEndBlocked: null })
    expect(second.cycleEnds!.token).toMatch(HEX12)
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect((await t.f.repos.ibPendingRepo.get(t.runId, ids[2]!))!.status).toBe('pending')

    const third = await confirmAllIbPending(t.run, deps, { acceptCycleEnd: second.cycleEnds!.token, acceptCycleEndOn: WED })
    expect(third).toMatchObject({ confirmed: 1, cycleEnds: null })
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2, 3])
  })
})
