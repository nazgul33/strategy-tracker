import { describe, expect, test } from 'bun:test'
import { applySellFill, emptyState, parseUsd, type ISODate } from '@st/core'
import type { NewFill, NewOrder } from '../src/domain/repo-types'
import { moveMrFills } from '../src/domain/mr/move-fills'
import { rebuildState } from '../src/domain/mr/recompute'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { fakeRepos } from './booking-fakes'
import { TODAY, adjustRows, asJson, createRun, deps, expectKind, getState } from './mr-rebooking-fixture'

type F = ReturnType<typeof fakeRepos>

const fill = (runId: number, o: Partial<Omit<NewFill, 'price'>> & { bucketIdx: number; side: 'buy' | 'sell'; shares: number; price: string; filledOn: ISODate }): NewFill => {
  const { price, ...rest } = o
  return { runId, ticker: 'SPY', fee: 0, source: 'manual', ...rest, price: parseUsd(price) }
}
const order = (runId: number, o: Partial<NewOrder> & { bucketIdx: number; tradeDate: ISODate }): NewOrder =>
  ({ runId, kind: 'sell_loc', limitPrice: parseUsd('12.00'), shares: 10, status: 'open', ...o })

// Inserts the fills and stores the state their replay gives, so the books match the history.
async function seed(f: F, runId: number, fills: NewFill[], pool = 100_000, buckets = 4) {
  for (const x of fills) await f.repos.fillRepo.insert(x)
  const state = rebuildState(await f.repos.fillRepo.listForRun(runId), pool, TODAY, buckets)
  await f.repos.bucketRepo.saveState(runId, state)
}
const snapshot = async (f: F, runId: number) => asJson({ state: await getState(f, runId), fills: f._stores.fills, ledger: f._stores.ledger, orders: f._stores.orders })

describe('moveMrFills', () => {
  test('moves a sell from bucket A to bucket B', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [
      fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' }),
      fill(runId, { bucketIdx: 1, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-06' }),
      fill(runId, { bucketIdx: 0, side: 'sell', shares: 10, price: '12.00', filledOn: '2026-01-08' }),
    ])
    await f.repos.orderRepo.insertMany([order(runId, { bucketIdx: 0, tradeDate: '2026-01-08', status: 'filled' }), order(runId, { bucketIdx: 1, tradeDate: '2026-01-08', status: 'cancelled' })])
    const ordersBefore = asJson(f._stores.orders)
    const cashBefore = (await getState(f, runId)).cashCents
    const seeded = await getState(f, runId)
    expect([seeded.buckets[0]!.state, seeded.buckets[1]!.state]).toEqual(['empty', 'held'])

    const res = await moveMrFills(runId, { fillIds: [3], toBucket: 1 }, deps(f))

    expect(res).toEqual({ moved: 1, deltaCents: 0 })
    const st = await getState(f, runId)
    expect(st.buckets[0]).toMatchObject({ state: 'held', shares: 10 })
    expect(st.buckets[1]!.state).toBe('empty')
    expect(st.cashCents).toBe(cashBefore)
    expect(f._stores.fills.find((x) => x.id === 3)!.bucketIdx).toBe(1)
    expect(adjustRows(f)).toHaveLength(0)
    expect(asJson(f._stores.orders)).toBe(ordersBefore)
  })

  test('moves a buy into an empty bucket', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' })])

    const res = await moveMrFills(runId, { fillIds: [1], toBucket: 2 }, deps(f))

    expect(res).toEqual({ moved: 1, deltaCents: 0 })
    const st = await getState(f, runId)
    expect(st.buckets[2]).toMatchObject({ state: 'held', shares: 10, filledOn: '2026-01-05' })
    expect(st.buckets[0]!.state).toBe('empty')
  })

  test('merges a moved buy into a held bucket', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [
      fill(runId, { bucketIdx: 1, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' }),
      fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '12.00', filledOn: '2026-01-07' }),
    ])

    await moveMrFills(runId, { fillIds: [2], toBucket: 1 }, deps(f))

    const st = await getState(f, runId)
    expect(st.buckets[1]).toMatchObject({ state: 'held', shares: 20, buyPrice: parseUsd('11.00'), filledOn: '2026-01-05' })
    expect(st.buckets[0]!.state).toBe('empty')
  })

  test('moves several fills of one bucket', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [
      fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' }),
      fill(runId, { bucketIdx: 0, side: 'sell', shares: 4, price: '12.00', filledOn: '2026-01-08' }),
    ])
    const cashBefore = (await getState(f, runId)).cashCents

    const res = await moveMrFills(runId, { fillIds: [2, 1], toBucket: 3 }, deps(f))

    expect(res).toEqual({ moved: 2, deltaCents: 0 })
    const st = await getState(f, runId)
    expect(st.buckets[3]).toMatchObject({ state: 'held', shares: 6, filledOn: '2026-01-05' })
    expect(st.buckets[0]!.state).toBe('empty')
    expect(st.cashCents).toBe(cashBefore)
    expect(f._stores.fills.map((x) => x.bucketIdx)).toEqual([3, 3])
  })

  test('refuses with the replay’s code and writes nothing when the first buy moves without its later sell', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [
      fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' }),
      fill(runId, { bucketIdx: 0, side: 'sell', shares: 4, price: '12.00', filledOn: '2026-01-08' }),
    ])
    const replayKind = (await expectKind(async () => applySellFill(emptyState(4), 0, 4, parseUsd('12.00'), 0))).kind
    const before = await snapshot(f, runId)

    const e = await expectKind(() => moveMrFills(runId, { fillIds: [1], toBucket: 2 }, deps(f)))

    expect(e.kind).toBe(replayKind)
    expect(e.kind).toBe('bucket-not-held')
    expect(await snapshot(f, runId)).toBe(before)
  })

  test('refuses no-fill for an id of another run or none at all', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    const other = await createRun(f, 100_000, 4)
    await seed(f, runId, [fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' })])
    await f.repos.fillRepo.insert(fill(other, { bucketIdx: 0, side: 'buy', shares: 5, price: '10.00', filledOn: '2026-01-05' }))
    const before = await snapshot(f, runId)

    expect((await expectKind(() => moveMrFills(runId, { fillIds: [2], toBucket: 1 }, deps(f)))).kind).toBe('no-fill')
    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1, 99], toBucket: 1 }, deps(f)))).kind).toBe('no-fill')
    expect(await snapshot(f, runId)).toBe(before)
  })

  test('refuses mixed-buckets, same-bucket and invalid-bucket', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [
      fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' }),
      fill(runId, { bucketIdx: 1, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-06' }),
    ])
    const before = await snapshot(f, runId)

    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1, 2], toBucket: 2 }, deps(f)))).kind).toBe('mixed-buckets')
    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1], toBucket: 0 }, deps(f)))).kind).toBe('same-bucket')
    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1], toBucket: 4 }, deps(f)))).kind).toBe('invalid-bucket')
    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1], toBucket: -1 }, deps(f)))).kind).toBe('invalid-bucket')
    expect(await snapshot(f, runId)).toBe(before)
  })

  test('refuses move-planned-since when A or B has an order dated after the earliest fill, and allows one of the fill’s own day', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' })])

    await f.repos.orderRepo.insertMany([order(runId, { bucketIdx: 0, tradeDate: '2026-01-06', status: 'cancelled' })])
    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1], toBucket: 1 }, deps(f)))).kind).toBe('move-planned-since')
    f._stores.orders.length = 0

    await f.repos.orderRepo.insertMany([order(runId, { bucketIdx: 1, tradeDate: '2026-01-06', kind: 'buy_loc', status: 'stale' })])
    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1], toBucket: 1 }, deps(f)))).kind).toBe('move-planned-since')
    f._stores.orders.length = 0

    await f.repos.orderRepo.insertMany([order(runId, { bucketIdx: 0, tradeDate: '2026-01-05', kind: 'buy_loc', status: 'filled' }), order(runId, { bucketIdx: 2, tradeDate: '2026-01-09' })])
    expect(await moveMrFills(runId, { fillIds: [1], toBucket: 1 }, deps(f))).toEqual({ moved: 1, deltaCents: 0 })
    expect(f._stores.fills[0]!.bucketIdx).toBe(1)
  })

  test('books one fill-move adjust row for the cash the history differs from the stored cash', async () => {
    const f = fakeRepos()
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' })])
    const st = await getState(f, runId)
    st.cashCents += 1_234
    await f.repos.bucketRepo.saveState(runId, st)

    const res = await moveMrFills(runId, { fillIds: [1], toBucket: 2 }, deps(f))

    expect(res).toEqual({ moved: 1, deltaCents: -1_234 })
    const adj = adjustRows(f)
    expect(adj).toHaveLength(1)
    expect(adj[0]).toMatchObject({ runId, kind: 'adjust', amountCents: -1_234 })
    expect(JSON.parse(adj[0].ref!)).toEqual({ fillIds: [1], bookedOn: TODAY, reason: 'fill-move' })
    expect((await getState(f, runId)).cashCents).toBe(st.cashCents - 1_234)
  })

  test('refuses split-answered for a fill dated before an answered split, writing nothing', async () => {
    const f = fakeRepos()
    f._stores.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    const runId = await createRun(f, 100_000, 4)
    await seed(f, runId, [fill(runId, { bucketIdx: 0, side: 'buy', shares: 10, price: '10.00', filledOn: '2026-01-05' })])
    await f.repos.runSplitRepo.insert({
      runId, ticker: 'SPY', effectiveOn: '2026-01-10', numerator: 1, denominator: 5, kind: 'confirmed', sharesAfter: 2, cashInLieuCents: 0,
      sharesBefore: 10, stateBefore: null,
    })
    const before = await snapshot(f, runId)

    expect((await expectKind(() => moveMrFills(runId, { fillIds: [1], toBucket: 1 }, deps(f)))).kind).toBe('split-answered')
    expect(await snapshot(f, runId)).toBe(before)
  })
})
