import { test, expect, beforeAll } from 'bun:test'
import { describeIf } from './db-gate'
import { sql, type SQL } from 'drizzle-orm'
import { getDb, applyMigrations } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import type { PendingDecisionPatch } from '../src/domain/mr/booking'
import type { NewOrder, OrderStatus } from '../src/domain/repo-types'
import { seedPriceHistory } from './price-seed'

describeIf('db integration', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  // The driver returns [rows, fields] for a SELECT; drizzle types raw execute as the write header.
  async function selectRows<T>(q: SQL): Promise<T[]> {
    const [rows] = (await db.execute(q)) as unknown as [T[], unknown]
    return rows
  }


  test('price history: upsert is idempotent, listForTicker merges runs', async () => {
    const ticker = 'PH' + Date.now()
    const first = await seedPriceHistory(db, [
      { ticker, tradeDate: '2026-02-10', close: 11000000n },
      { ticker, tradeDate: '2026-02-11', close: 11100000n },
    ])
    expect(first).toBe(2)
    const second = await seedPriceHistory(db, [
      { ticker, tradeDate: '2026-02-10', close: 11050000n }, // revised close
      { ticker, tradeDate: '2026-02-11', close: 11100000n },
    ])
    expect(second).toBe(2)

    let rows = await repos.priceHistoryRepo.listForTicker(ticker)
    expect(rows.map((r) => r.tradeDate)).toEqual(['2026-02-10', '2026-02-11'])
    expect(rows[0].close).toBe(11050000n)

    const other = await repos.priceHistoryRepo.listForTicker(ticker, '2026-02-11')
    expect(other.length).toBe(1)
    expect(other[0].tradeDate).toBe('2026-02-11')
    expect(await repos.priceHistoryRepo.listForTicker('NOPE' + Date.now())).toEqual([])

    // DATE column must arrive as a plain ISO string, never a Date instance
    expect((rows[0].tradeDate as unknown) instanceof Date).toBe(false)
  })

  test('order cancel reason round trip', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'RT' + Date.now(), name: `rt-cancel-${Date.now()}`, poolCents: 1000, costPpm: 10 })
    await repos.orderRepo.insertMany([{
      runId, tradeDate: '2026-11-11', kind: 'sell_loc', bucketIdx: 0,
      limitPrice: 35000000n, shares: 5, status: 'open',
    }])
    const rows = await repos.orderRepo.listForDate('2026-11-11')
    const open = rows.find((o) => o.runId === runId)!
    expect(open).toBeTruthy()
    expect(open!.cancelReason).toBeNull()

    const fetched = await repos.orderRepo.get(open.id)
    expect(fetched!.id).toBe(open.id)
    expect(await repos.orderRepo.get(999999999)).toBeNull()

    await repos.orderRepo.setStatus(open.id, 'cancelled', 'stale-price')
    const after = await repos.orderRepo.get(open.id)
    expect(after!.status).toBe('cancelled')
    expect(after!.cancelReason).toBe('stale-price')

    await repos.orderRepo.setStatus(open.id, 'open') // legacy call: must not clear nor set a reason
    expect((await repos.orderRepo.get(open.id))!.cancelReason).toBe('stale-price')

    await repos.orderRepo.setStatus(open.id, 'cancelled', 'split') // a text replaces it
    expect((await repos.orderRepo.get(open.id))!.cancelReason).toBe('split')
    await repos.orderRepo.setStatus(open.id, 'open', null) // null clears it
    expect(await repos.orderRepo.get(open.id)).toMatchObject({ status: 'open', cancelReason: null })
  })

  test('orderRepo.listForRunFrom bounds by trade date and run', async () => {
    const uniq = Date.now()
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'LF' + uniq, name: 'from-' + uniq, poolCents: 1000, costPpm: 10 })
    const otherId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'LG' + uniq, name: 'from-other-' + uniq, poolCents: 1000, costPpm: 10 })
    const mk = (id: number, tradeDate: string, status: OrderStatus): NewOrder => ({ runId: id, tradeDate, kind: 'sell_loc', bucketIdx: 0, limitPrice: 35000000n, shares: 5, status })
    await repos.orderRepo.insertMany([
      mk(runId, '2026-11-11', 'open'), mk(runId, '2026-11-09', 'open'), mk(runId, '2026-11-10', 'cancelled'), mk(otherId, '2026-11-10', 'open'),
    ])
    const rows = await repos.orderRepo.listForRunFrom(runId, '2026-11-10')
    expect(rows.map((o) => o.tradeDate).sort()).toEqual(['2026-11-10', '2026-11-11'])
    expect(rows.every((o) => o.runId === runId)).toBe(true)
    expect(rows.map((o) => o.id)).toEqual([...rows.map((o) => o.id)].sort((a, b) => a - b))
  })

  test('fillRepo: the order type and values a sell was booked with round-trip, an edit keeps them, a fill without them reads null', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'FO' + Date.now(), name: 'fill-order-' + Date.now(), poolCents: 1000, costPpm: 10 })
    const base = { runId, bucketIdx: 0, side: 'sell' as const, ticker: 'F', shares: 4, price: 971000n, fee: 0, filledOn: '2026-01-05', source: 'capture' as const }
    await repos.fillRepo.insert({ ...base, orderType: 'stop', orderPrice: 0n, orderedShares: 4 })
    await repos.fillRepo.insert({ ...base, source: 'manual' })
    const [typed, plain] = await repos.fillRepo.listForRun(runId)
    expect(typed).toMatchObject({ orderType: 'stop', orderPrice: 0n, orderedShares: 4 })
    expect(plain).toMatchObject({ orderType: null, orderPrice: null, orderedShares: null })
    await repos.fillRepo.update(runId, typed!.id, { shares: 5, price: 972000n })
    expect((await repos.fillRepo.listForRun(runId))[0]).toMatchObject({ shares: 5, orderType: 'stop', orderPrice: 0n, orderedShares: 4 })
  })

  test('fillRepo: a buy\'s order evidence and the order time round-trip, an edit keeps them', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'FT' + Date.now(), name: 'fill-time-' + Date.now(), poolCents: 1000, costPpm: 10 })
    const base = { runId, bucketIdx: 0, side: 'buy' as const, ticker: 'F', shares: 4, price: 971000n, fee: 0, filledOn: '2026-01-05', source: 'capture' as const }
    await repos.fillRepo.insert({ ...base, orderType: 'unknown', orderPrice: 971000n, orderedShares: 4, orderTime: '22:00:25' })
    await repos.fillRepo.insert({ ...base, source: 'manual' })
    const [timed, plain] = await repos.fillRepo.listForRun(runId)
    expect(timed).toMatchObject({ orderType: 'unknown', orderPrice: 971000n, orderedShares: 4, orderTime: '22:00:25' })
    expect(plain).toMatchObject({ orderType: null, orderTime: null })
    await repos.fillRepo.update(runId, timed!.id, { shares: 5 })
    expect((await repos.fillRepo.listForRun(runId))[0]).toMatchObject({ shares: 5, orderTime: '22:00:25' })
  })

  test('capture_choices has an index on (chat_id, created_at)', async () => {
    const rows = await selectRows<{ COLUMN_NAME: string; SEQ_IN_INDEX: number }>(sql`select COLUMN_NAME, SEQ_IN_INDEX from information_schema.statistics where table_schema = database() and table_name = 'capture_choices' and index_name = 'capture_choices_chat_created_idx' order by SEQ_IN_INDEX`)
    expect(rows.map((r) => r.COLUMN_NAME)).toEqual(['chat_id', 'created_at'])
  })

  test('fillRepo: update is run-scoped, listForRun is id-ascending, deleteById is run-scoped', async () => {
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'FE' + Date.now(), name: 'fill-edit-' + Date.now(), poolCents: 1000, costPpm: 10 })
    const otherId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'FX' + Date.now(), name: 'fill-edit-other-' + Date.now(), poolCents: 1000, costPpm: 10 })
    await repos.fillRepo.insert({ runId, bucketIdx: 0, side: 'buy', ticker: 'F', shares: 10, price: 1000000n, fee: 5, filledOn: '2026-01-05', source: 'manual' })
    await repos.fillRepo.insert({ runId, bucketIdx: 1, side: 'buy', ticker: 'F', shares: 20, price: 2000000n, fee: 7, filledOn: '2026-01-06', source: 'manual' })
    await repos.fillRepo.insert({ runId: otherId, bucketIdx: 0, side: 'buy', ticker: 'F', shares: 30, price: 3000000n, fee: 9, filledOn: '2026-01-07', source: 'manual' })

    let fills = await repos.fillRepo.listForRun(runId)
    expect(fills.length).toBe(2)
    expect(fills.map((f) => f.shares)).toEqual([10, 20])

    // update the older fill's shares/price/fee — price is bigint myriadths
    const olderId = fills[0].id
    await repos.fillRepo.update(runId, olderId, { shares: 12, price: 1800000n, fee: 400 })
    fills = await repos.fillRepo.listForRun(runId)
    const updated = fills.find((f) => f.id === olderId)!
    expect(updated.shares).toBe(12)
    expect(updated.price).toBe(1800000n)
    expect(typeof updated.price).toBe('bigint')
    expect(updated.fee).toBe(400)
    const untouched = fills.find((f) => f.id !== olderId)!
    expect(untouched.shares).toBe(20)
    expect(untouched.price).toBe(2000000n)
    expect(untouched.fee).toBe(7)

    // a fillId from a different run must not be touched
    const foreignId = (await repos.fillRepo.listForRun(otherId))[0].id
    await repos.fillRepo.update(runId, foreignId, { shares: 999 })
    const foreignAfter = await repos.fillRepo.listForRun(otherId)
    expect(foreignAfter.length).toBe(1)
    expect(foreignAfter[0].shares).toBe(30)
    expect((await repos.fillRepo.listForRun(runId)).length).toBe(2)

    // ascending id order is guaranteed by SQL, not by insertion luck: shove
    // the older row's id past the newer row's and re-read
    const before = await repos.fillRepo.listForRun(runId)
    const lo = before[0].id
    const hi = before[1].id
    await db.execute(sql.raw(`UPDATE mr_fills SET id = ${hi + 10} WHERE id = ${lo}`))
    const shuffled = await repos.fillRepo.listForRun(runId)
    expect(shuffled.map((f) => f.id)).toEqual([hi, hi + 10])
    expect(shuffled.map((f) => f.shares)).toEqual([20, 12])

    // deleteById is run-scoped: a foreign id must not touch either run
    await repos.fillRepo.deleteById(runId, foreignId)
    expect((await repos.fillRepo.listForRun(runId)).map((f) => f.id)).toEqual([hi, hi + 10])
    expect((await repos.fillRepo.listForRun(otherId)).length).toBe(1)

    // own id deletes exactly that row, not merely the newest
    await repos.fillRepo.deleteById(runId, hi)
    let after = await repos.fillRepo.listForRun(runId)
    expect(after.length).toBe(1)
    expect(after[0].id).toBe(hi + 10)
    expect(after[0].shares).toBe(12)
    expect((await repos.fillRepo.listForRun(otherId)).length).toBe(1)

    // a not-present id is a harmless no-op
    await repos.fillRepo.deleteById(runId, 99999999)
    expect((await repos.fillRepo.listForRun(runId)).map((f) => f.id)).toEqual([hi + 10])

    // empties the run, and a repeat call on the now-empty run is a no-op
    await repos.fillRepo.deleteById(runId, hi + 10)
    expect(await repos.fillRepo.listForRun(runId)).toEqual([])
    await repos.fillRepo.deleteById(runId, hi + 10)
    expect(await repos.fillRepo.listForRun(runId)).toEqual([])
  })
})

