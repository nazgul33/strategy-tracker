import { describe, test, expect, spyOn } from 'bun:test'
import type { ISODate } from '@st/core'
import { parseUsd } from '@st/core/money'
import {
  confirmMrPendingFill, manualMrFill, runMrBooking,
  type FillBookingDeps, type OrderRow,
} from '../src/domain/mr/booking'
import { withRunLock } from '../src/domain/run-lock'
import { silentNotifier } from './booking-fakes'
import { ev } from './mr-sell-attribute-fixture'
import { D, sellSetup, sellTyped, orderOf, bookInput, pair, held1, type Held, type Ord } from './mr-sell-fixture'
import { seedRead } from './read-seed'

const STOP = ev('stop')
const STOP_TYPE = '매도/STOP(시장가)'

// Two held buckets, each with a target and a stop; a 10-share stop fill at 96.50 fits both stops, bucket 0's the nearer.
const twoStops: Held[] = [{ idx: 0, shares: 10, buy: '100.00' }, { idx: 1, shares: 10, buy: '100.00' }]
const twoStopsBook: Ord[] = [
  { idx: 0, kind: 'sell_loc', price: '103.00' }, { idx: 0, kind: 'stop_sell', price: '97.00' },
  { idx: 1, kind: 'sell_loc', price: '105.00' }, { idx: 1, kind: 'stop_sell', price: '99.00' },
]

describe('sell matching with target and stop legs', () => {
  describe('notifying the operator of the cancelled leg', () => {
    type Notified = { runId: number; order: OrderRow }
    const withNotifier = (deps: FillBookingDeps, notified: Notified[]): FillBookingDeps => ({
      ...deps,
      notify: { ...silentNotifier, siblingCancelled: async (runId, order) => { notified.push({ runId, order: { ...order } }) } },
    })

    test('every cancelled leg gets its own notification, lowest id first, also after one that fails', async () => {
      const { f, deps, runId } = await sellSetup(held1, [...pair, { idx: 1, kind: 'market_sell', price: '0' }])
      const notified: Notified[] = []
      const errors = spyOn(console, 'error').mockImplementation(() => {})
      try {
        const d: FillBookingDeps = {
          ...deps,
          notify: { ...silentNotifier, siblingCancelled: async (rid, order) => { notified.push({ runId: rid, order: { ...order } }); if (notified.length === 1) throw new Error('flaky') } },
        }
        await runMrBooking(bookInput(runId, 10, '103.00'), d)
        expect(notified.map((n) => n.order.kind)).toEqual(['stop_sell', 'market_sell'])
        expect(notified.map((n) => n.order.id)).toEqual([orderOf(f, 1, 'stop_sell').id, orderOf(f, 1, 'market_sell').id])
        expect(errors).toHaveBeenCalledTimes(1)
      } finally { errors.mockRestore() }
    })

    // A screenshot of yesterday's fills, confirmed today after the morning re-plan:
    // today's legs are live at the broker against shares the operator no longer holds.
    test('a prior-day fill that empties the bucket also pulls and announces today legs', async () => {
      const yesterday: ISODate = '2026-11-11'
      const { f, deps, runId } = await sellSetup(
        [{ idx: 1, shares: 10, buy: '100.00' }, { idx: 2, shares: 10, buy: '100.00' }],
        [
          { idx: 1, kind: 'sell_loc', price: '103.00', tradeDate: yesterday },
          { idx: 1, kind: 'stop_sell', price: '97.00', tradeDate: yesterday },
          { idx: 1, kind: 'sell_loc', price: '103.00' },
          { idx: 1, kind: 'stop_sell', price: '97.00' },
          { idx: 2, kind: 'sell_loc', price: '103.00' },
          { idx: 2, kind: 'stop_sell', price: '97.00' },
        ],
      )
      const notified: Notified[] = []
      const legs = (idx: number, tradeDate: string) => f._stores.orders.filter((o: any) => o.bucketIdx === idx && o.tradeDate === tradeDate)
      const matched = legs(1, yesterday).find((o) => o.kind === 'stop_sell')!
      const { cancelledIds: cancelled } = await runMrBooking(
        { ...bookInput(runId, 10, '96.50'), filledOn: yesterday },
        withNotifier(deps, notified),
      )
      expect(matched.status).toBe('filled')
      const expectedIds = [...legs(1, yesterday).filter((o: any) => o.id !== matched.id), ...legs(1, D)].map((o: any) => o.id)
      expect(cancelled).toEqual(expectedIds)
      for (const o of [...legs(1, yesterday), ...legs(1, D)]) {
        if (o.id !== matched.id) expect(o).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
      }
      expect(notified.map((n) => n.order.id)).toEqual(expectedIds)
      expect(legs(2, D).every((o: any) => o.status === 'open')).toBe(true)
    })

    test('a buy, and an emptying sell with no other open leg, notify nobody', async () => {
      const { deps, runId } = await sellSetup(held1, [{ idx: 1, kind: 'market_sell', price: '0' }])
      const notified: Notified[] = []
      const d = withNotifier(deps, notified)
      await manualMrFill(runId, { side: 'buy', shares: 5, price: '50.00', filledOn: D }, d)
      await manualMrFill(runId, { side: 'sell', shares: 10, price: '99.00', filledOn: D }, d)
      expect(notified).toHaveLength(0)
    })

    test('confirming a pending sell notifies too', async () => {
      const { f, deps, runId } = await sellSetup(held1, pair)
      const notified: Notified[] = []
      const pid = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'sell', ticker: 'AAPL', shares: 10, price: parseUsd('96.50'), fee: null, filledOn: D, status: 'pending' })
      await confirmMrPendingFill(pid, null, withNotifier(deps, notified))
      expect(notified).toHaveLength(1)
      expect(notified[0]!.order).toMatchObject({ kind: 'sell_loc', bucketIdx: 1 })
      expect(notified[0]!.runId).toBe(runId)
    })

    test('the notifier runs after the run lock is released', async () => {
      const { deps, runId } = await sellSetup(held1, pair)
      let seen = 'never called'
      // withRunLock is not reentrant: a probe queued from inside the lock can only wait, so it loses the race.
      const d: FillBookingDeps = {
        ...deps,
        notify: {
          ...silentNotifier,
          siblingCancelled: async (rid) => {
            seen = await Promise.race([withRunLock(rid, async () => 'free'), new Promise<string>((r) => setTimeout(() => r('held'), 100))])
          },
        },
      }
      await manualMrFill(runId, { side: 'sell', shares: 10, price: '96.50', filledOn: D }, d)
      expect(seen).toBe('free')
    })

    test('a failing notifier never fails the booking: fill, ledger row and cancel are all persisted', async () => {
      const { f, deps, runId } = await sellSetup(held1, pair)
      const errors = spyOn(console, 'error').mockImplementation(() => {})
      try {
        const d: FillBookingDeps = { ...deps, notify: { ...silentNotifier, siblingCancelled: async () => { throw new Error('telegram-down') } } }
        const { cancelledIds: cancelled } = await runMrBooking(bookInput(runId, 10, '96.50'), d)
        expect(f._stores.fills).toHaveLength(1)
        expect(f._stores.fills[0]).toMatchObject({ runId, bucketIdx: 1, side: 'sell', shares: 10 })
        expect(f._stores.ledger).toHaveLength(1)
        expect(f._stores.ledger[0].kind).toBe('sell')
        expect(orderOf(f, 1, 'sell_loc')).toMatchObject({ status: 'cancelled', cancelReason: 'broker-filled' })
        expect(orderOf(f, 1, 'stop_sell').status).toBe('filled')
        expect((await f.repos.bucketRepo.loadState(runId)).buckets[1]!.state).toBe('empty')
        expect(cancelled).toEqual([orderOf(f, 1, 'sell_loc').id])
        expect(errors).toHaveBeenCalledTimes(1)
      } finally { errors.mockRestore() }
    })
  })
})

describe('delivery of the attribution notice', () => {
  test('a failing attribution notice still lets the sibling notices through', async () => {
    const { f, deps, rec, runId } = await sellSetup(twoStops, twoStopsBook, (base) => ({ ...base, sellAttributed: async () => { throw new Error('telegram-down') } }))
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await sellTyped(runId, 10, '96.50', deps, STOP)
      expect(f._stores.fills).toHaveLength(1)
      expect(rec.siblings).toHaveLength(1)
      expect(errors).toHaveBeenCalledTimes(1)
    } finally { errors.mockRestore() }
  })

  test('confirming a pending sell sends the attribution notice after the run lock is released', async () => {
    let seen = 'never called'
    const { f, deps, runId } = await sellSetup(twoStops, twoStopsBook, (base) => ({
      ...base,
      sellAttributed: async (rid) => {
        seen = await Promise.race([withRunLock(rid, async () => 'free'), new Promise<string>((r) => setTimeout(() => r('held'), 100))])
      },
    }))
    const pid = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'sell', ticker: 'AAPL', shares: 10, price: parseUsd('96.50'), fee: null, filledOn: D, status: 'pending' })
    await seedRead(f._stores.records.captureReadRepo, 'mr', pid, { side: 'sell', orderType: STOP_TYPE })
    await confirmMrPendingFill(pid, null, deps)
    expect(seen).toBe('free')
  })
})
