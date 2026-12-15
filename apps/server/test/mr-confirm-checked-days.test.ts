import { describe, expect, test } from 'bun:test'
import { withRunLock } from '../src/domain/run-lock'
import { pressSetup, D } from './mr-confirm-checked-fixture'
import { recordingNotifier } from './booking-fakes'

const BUY = `${D}:buy`
const SELL = `${D}:sell`
const read = (shares: number, price: string, side: 'buy' | 'sell' = 'buy') => ({ side, ticker: 'AAPL', shares, price, fee: '0.00', date: D })

describe('confirmCheckedMr: stale days, closed runs and what follows a day', () => {
  test('a stale version writes nothing', async () => {
    const t = await pressSetup()
    const row = await t.row({ shares: 3, price: 500_000n })
    const body = await t.bodyOf({ [BUY]: { take: [`L${row}`] } })
    // another write lands on the day between the page and the press
    await t.book('buy', 2, '70.00', { bucketIdx: 4 })
    const before = await t.books()

    const res = await t.pressBody(body)

    expect(res.days).toEqual([{ day: D, groups: [BUY], status: 'stale', booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [{ key: `L${row}`, error: 'pending-view-changed' }] }])
    expect(await t.books()).toEqual(before)
  })

  test('a row edited between the read and the press makes the day stale', async () => {
    const t = await pressSetup()
    const row = await t.row({ shares: 3, price: 500_000n })
    const body = await t.bodyOf({ [BUY]: { take: [`L${row}`] } })
    await t.f.repos.pendingRepo.update(row, { side: 'buy', shares: 4, price: 500_000n, fee: null, filledOn: D })
    const before = await t.books()

    const res = await t.pressBody(body)

    expect(res.days[0]).toMatchObject({ status: 'stale', refused: [{ key: `L${row}`, error: 'pending-view-changed' }] })
    expect(await t.books()).toEqual(before)
    expect(await t.fills()).toEqual([])
  })

  test('a row decided between the read and the press makes the day stale', async () => {
    const t = await pressSetup()
    const row = await t.row({ shares: 3, price: 500_000n })
    const other = await t.row({ shares: 2, price: 400_000n })
    const body = await t.bodyOf({ [BUY]: { take: [`L${row}`, `L${other}`] } })
    await t.f.repos.pendingRepo.decide(other, 'rejected')
    const res = await t.pressBody(body)
    expect(res.days[0]).toMatchObject({ status: 'stale' })
    expect(await t.fills()).toEqual([])
  })

  test('a row that flips after the day was read makes the day stale and rolls its earlier steps back', async () => {
    const t = await pressSetup()
    const fillId = await t.book('buy', 10, '12.00', { bucketIdx: 3 })
    const replacing = await t.row({ shares: 8, price: 125_000n })
    const fresh = await t.row({ shares: 2, price: 700_000n })
    const body = await t.bodyOf({ [BUY]: { take: [`L${replacing}`, `L${fresh}`], delete: [`R${fillId}`] } })
    const before = await t.books()
    const decide = t.f.repos.pendingRepo.decide
    // the row is decided elsewhere at the moment the day flips it: its flip reports nothing changed
    t.f.repos.pendingRepo.decide = async (id, ...rest) => (id === fresh ? false : decide(id, ...rest))

    const res = await t.pressBody(body)

    expect(res.days[0]).toMatchObject({ status: 'stale' })
    expect(await t.books()).toEqual(before)
  })

  test('a close since the press began refuses every ticked key run-closed', async () => {
    const t = await pressSetup()
    const row = await t.row({ shares: 3, price: 500_000n })
    const body = await t.bodyOf({ [BUY]: { take: [`L${row}`] } })
    await t.f.repos.runRepo.updateStatus(t.runId, 'closed')

    const res = await t.pressBody(body)

    expect(res.days[0]).toMatchObject({ status: 'refused', error: 'run-closed', refused: [{ key: `L${row}`, error: 'run-closed' }] })
    expect(await t.fills()).toEqual([])
    expect(t.f._stores.pending[0]!.status).toBe('pending')
  })

  test('notices go out after the commit and the lock, and none for a refused day', async () => {
    const t = await pressSetup()
    const events: string[] = []
    const rec = recordingNotifier()
    const inTx = t.deps.inTransaction
    const deps = {
      ...t.deps,
      notify: {
        ...rec.notify,
        siblingCancelled: async (runId: number, order: Parameters<typeof rec.notify.siblingCancelled>[1]) => {
          // the run's lock is free again: taking it here would never return otherwise
          await withRunLock(runId, async () => { events.push('lock-free') })
          events.push('notice')
          await rec.notify.siblingCancelled(runId, order)
        },
      },
      inTransaction: (async (fn: Parameters<typeof inTx>[0]) => {
        events.push('begin')
        const out = await inTx(fn)
        events.push('commit')
        return out
      }) as typeof inTx,
    }
    await t.book('buy', 10, '100.00', { bucketIdx: 0, filledOn: '2026-11-02' })
    await t.f.repos.orderRepo.insertMany([
      { runId: t.runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_030_000n, shares: 10, status: 'open' },
      { runId: t.runId, tradeDate: D, kind: 'stop_sell', bucketIdx: 0, limitPrice: 970_000n, shares: 10, status: 'open' },
    ])
    const sell = await t.row({ side: 'sell', shares: 10, price: 1_030_000n }, { side: 'sell', shares: 10, price: 1_030_000n, orderType: '매도/LOC', orderPrice: 1_030_000n, orderPriceRead: true, orderedShares: 10 })
    const body = await t.bodyOf({ [SELL]: { take: [`L${sell}`] } })

    const res = await (await import('../src/domain/mr-confirm-checked')).confirmCheckedMr(t.runId, body, deps)

    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect(events).toEqual(['begin', 'commit', 'lock-free', 'notice'])
    expect(rec.siblings.map((s) => [s.order.kind, s.order.bucketIdx])).toEqual([['stop_sell', 0]])

    // a refused day sends nothing
    const u = await pressSetup('refused')
    await u.book('buy', 10, '100.00', { bucketIdx: 0, filledOn: '2026-11-02' })
    await u.book('buy', 10, '90.00', { bucketIdx: 1, filledOn: '2026-11-03' })
    const gone = await u.book('buy', 10, '200.00', { bucketIdx: 3 })
    // the delete empties bucket 3, so a delete whose notices leaked would orphan this open leg
    await u.f.repos.orderRepo.insertMany([{ runId: u.runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 3, limitPrice: 2_100_000n, shares: 10, status: 'open' }])
    // a waiting buy on the day, so the buy group exists and its right box can be ticked
    const waiting = await u.row({ shares: 3, price: 1_900_000n })
    const ambiguous = await u.row({ side: 'sell', shares: 4, price: 1_050_000n })
    expect((await u.keyOf(`R${gone}`)).right).toMatchObject({ disabled: null })
    const refused = await u.press({ [BUY]: { delete: [`R${gone}`] }, [SELL]: { take: [`L${ambiguous}`] } })
    expect(refused.days[0]).toMatchObject({ status: 'refused', error: 'choose-bucket', refused: [{ key: `R${gone}`, error: 'pending-day-held', by: `L${ambiguous}` }, { key: `L${ambiguous}`, error: 'choose-bucket' }] })
    expect((await u.fills()).map((f) => f.id)).toContain(gone)
    expect(u.f._stores.pending.find((p) => p.id === waiting)!.status).toBe('pending')
    expect(u.rec.siblings).toEqual([])
    expect(u.rec.orphans).toEqual([])
    expect(u.rec.attributions).toEqual([])
  })

  test('a delete that empties a bucket tells the owner which buy lost its legs, after the commit', async () => {
    const t = await pressSetup()
    const buy = await t.book('buy', 10, '100.00', { bucketIdx: 0 })
    await t.f.repos.orderRepo.insertMany([{ runId: t.runId, tradeDate: D, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_030_000n, shares: 10, status: 'open' }])
    await t.row({ shares: 3, price: 500_000n })
    const stray = await t.row({ shares: 3, price: 2_000_000n })
    expect(stray).toBeGreaterThan(0)
    const res = await t.press({ [BUY]: { delete: [`R${buy}`] } })
    expect(res.days[0]).toMatchObject({ status: 'done' })
    expect(t.rec.orphans.map((o) => [o.order.kind, o.order.bucketIdx])).toEqual([['sell_loc', 0]])
  })

  test('a keep tick raises the keep flag, and a screenshot whose rows are all decided loses its image after the day', async () => {
    const t = await pressSetup()
    const kept = await t.shot([read(3, '50.00')], 'kept')
    const gone = await t.shot([read(2, '40.00')], 'gone')
    const partly = await t.shot([read(4, '30.00'), read(5, '20.00')], 'partly')
    const [partlyA] = partly.ids
    const images = () => t.f._stores.captureImages.map((i) => [i.captureId, i.keep])
    expect(images()).toEqual([[kept.captureId, false], [gone.captureId, false], [partly.captureId, false]])

    const res = await t.press({ [BUY]: { take: [`L${kept.ids[0]}`, `L${gone.ids[0]}`, `L${partlyA}`], keep: [`L${kept.ids[0]}`] } })

    expect(res.days[0]).toMatchObject({ status: 'done', booked: 3 })
    // the kept one stays and is flagged, the other whose rows are all decided goes, the one with a row still waiting stays
    expect(images()).toEqual([[kept.captureId, true], [partly.captureId, false]])
    expect(t.f._stores.pending.filter((p) => p.status === 'pending').map((p) => p.id)).toEqual([partly.ids[1]!])
  })

  test('a failing image drop is logged and never refuses the written day', async () => {
    const t = await pressSetup()
    const shot = await t.shot([read(3, '50.00')], 'drop')
    t.f.repos.captureImageRepo.deleteFor = async () => { throw new Error('disk gone') }
    const logged: string[] = []
    const was = console.error
    console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')) }
    try {
      const res = await t.press({ [BUY]: { take: [`L${shot.ids[0]}`] } })
      expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })
    } finally { console.error = was }
    expect(logged.join('\n')).toContain('disk gone')
    expect(await t.fills()).toHaveLength(1)
  })

  test('a run with no ticked key and no same line has nothing to write', async () => {
    const t = await pressSetup()
    await t.row({ shares: 3, price: 500_000n })
    const res = await t.press({ [BUY]: {} })
    expect(res.days).toEqual([{ day: D, groups: [BUY], status: 'done', booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [] }])
    expect(t.f._stores.pending[0]!.status).toBe('pending')
  })
})
