import { describe, expect, test } from 'bun:test'
import type { OutOrder } from '../src/domain/today-answer'
import { createApp } from '../src/http/app'
import { json, loginAs, makeDeps } from './http-fakes'
import { runMorningPipeline } from '../src/pipeline/day'
import { NEW, PREV, TODAY, TOMORROW, mrSplit, nyAt, type MrSplit } from './mr-split-fixture'
import { quietConsole } from './split-events-fixture'
import { HALVED, SPLIT, TODAY as SPLIT_DAY, allWorld } from './split-pause-all-fixture'

quietConsole()

const SENT = { kind: 'sent', same: false } as const
const SAME = { kind: 'sent', same: true } as const
const none = (why: 'inactive' | 'already-out' | 'blocked' | 'no-close' | 'deleted-fills' | 'split-open') => ({ kind: 'none' as const, why })
const EDITED = { kind: 'edited', sharesAfter: 60, cashInLieuCents: 0, numerator: 2, denominator: 1 } as const
/** The voided rows of the day, each with its figures after the 2-for-1. */
const VOIDED: OutOrder[] = [
  { side: 'buy', type: 'loc', shares: 14, price: 612_000n, then: { shares: 28, price: 306_000n } },
  { side: 'sell', type: 'loc', shares: 30, price: 660_000n, then: { shares: 60, price: 330_000n } },
]

/** Recorded at 10:45, after the morning's two rows. */
async function recorded(o: Parameters<typeof mrSplit>[0] = {}) {
  const m = await mrSplit(o)
  m.w.recorded()
  m.market.close = NEW
  return m
}

const listed = (m: MrSplit) => m.sent.filter((s) => s.startsWith('m  TQQQ'))

describe('today\'s orders of a mean reversion run', () => {
  test('N8: passes and jobs before his resume send nothing, his resume sends one list, a second resume answers already-out', async () => {
    const m = await recorded()
    await m.w.repos.runRepo.updateStatus(m.id, 'paused')
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    await m.pass()
    await runMorningPipeline(m.deps)
    expect(await m.send()).toEqual(none('inactive'))
    expect(listed(m)).toEqual([])
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SENT })
    expect(await m.resume()).toEqual({ kind: 'active' })
    expect(await m.send()).toEqual(none('already-out'))
    await m.pass()
    await runMorningPipeline(m.deps)
    expect(listed(m)).toHaveLength(1)
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })

  test('planning the day again does not age the buckets twice', async () => {
    const m = await recorded()
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    expect(await m.send()).toEqual(SENT)
    expect((await m.w.repos.bucketRepo.loadState(m.id)).ages[0]).toBe(3)
  })

  test('a fill of today stops the list, with fills, voided orders and 28 @ 30.60', async () => {
    const m = await recorded()
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    await m.fill('sell', 30, 660_000n, TODAY)
    expect(await m.send()).toEqual({
      kind: 'fill', fills: [{ side: 'sell', shares: 30, price: 660_000n, waiting: false }], voided: VOIDED, numerator: 2, denominator: 1,
    })
    expect(m.orders()).toHaveLength(2)
    expect(listed(m)).toEqual([])
  })

  test('a fill waiting in Pending does too', async () => {
    const m = await recorded()
    await m.pass()
    await m.waiting('sell', 30, 660_000n, TODAY)
    await m.answer({ kind: 'confirmed' })
    expect(await m.send()).toEqual({
      kind: 'fill', fills: [{ side: 'sell', shares: 30, price: 660_000n, waiting: true }], voided: VOIDED, numerator: 2, denominator: 1,
    })
    expect(m.orders()).toHaveLength(2)
  })

  test('after "no split" fills stop nothing: the sell is back once, and any buy of today leaves the buy row out', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.fill('buy', 1, 612_000n, PREV)
    await m.fill('buy', 1, 612_000n, TODAY)
    await m.pass()
    await m.answer({ kind: 'none' })
    expect(await m.send()).toEqual(SAME)
    expect(await m.send()).toEqual(none('already-out'))
    // The buys were booked into bucket 1 and the row is of bucket 2: booking takes the day's buy order whatever the bucket.
    expect(m.rowStates()).toEqual([['cancelled', 'split'], ['open', null]])
    expect(listed(m)).toHaveLength(0)
    expect(m.sent.filter((s) => s.startsWith('Nothing changed.'))).toHaveLength(1)
    expect(m.sent.at(-1)).not.toContain('Buy  LOC')
  })

  test('"no split" with his Resume later the same day opens the rows then', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.w.repos.runRepo.updateStatus(m.id, 'paused')
    await m.pass()
    await m.answer({ kind: 'none' })
    expect(await m.send()).toEqual(none('inactive'))
    expect(m.rowStates()).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
    m.clock.at = nyAt('14:00')
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SAME })
    expect(m.rowStates()).toEqual([['open', null], ['open', null]])
  })

  test('"no split" with no plan yet today plans it', async () => {
    const m = await mrSplit({ rows: 'none' })
    m.w.recorded()
    await m.fill('buy', 1, 612_000n, TODAY)
    await m.pass()
    await m.answer({ kind: 'none' })
    expect(await m.send()).toEqual(SENT)
    expect(m.openOf('sell_loc')).toEqual([[30, 660_000n]])
    expect(listed(m)).toHaveLength(1)
  })

  /** A fill of the split's day was booked, so he deletes it to answer with figures. */
  async function deletedFills(o: Parameters<typeof mrSplit>[0]) {
    const m = await recorded(o)
    await m.fill('sell', 10, 660_000n, TODAY)
    await m.pass()
    expect(await m.events()).toMatchObject([{ hadFills: true }])
    await m.w.repos.fillRepo.deleteById(m.id, m.w.f.fills.at(-1)!.id)
    await m.answer({ kind: 'confirmed' })
    return m
  }

  test('figures after he deleted fills: deleted-fills', async () => {
    const m = await deletedFills({})
    expect(await m.send()).toEqual(none('deleted-fills'))
    expect(m.orders()).toHaveLength(2)
  })

  /** The sell of the day booked as a screenshot or the form books it (its row becomes `filled`), the split, and that fill deleted again. */
  async function bookedThenDeleted() {
    const m = await mrSplit()
    const app = createApp({ ...makeDeps(m.w.f), today: m.deps.today, now: m.deps.now })
    const headers = { ...json, ...(await loginAs(app)) }
    const book = async (shares: number, price: string) => {
      const body = JSON.stringify({ side: 'sell', bucketIndex: 0, shares, price, fee: '0.00', filledOn: TODAY })
      expect((await app.request(`/api/mr/runs/${m.id}/fills`, { method: 'POST', headers, body })).status).toBe(200)
    }
    await book(30, '66.00')
    m.w.recorded()
    m.market.close = NEW
    await m.pass()
    expect(await m.events()).toMatchObject([{ hadFills: true }])
    expect((await app.request(`/api/mr/runs/${m.id}/fills/${m.w.f.fills.at(-1)!.id}`, { method: 'DELETE', headers })).status).toBe(200)
    await m.answer({ kind: 'confirmed' })
    expect(m.rowStates()).toContainEqual(['filled', null])
    return { m, book }
  }

  test('a row that the deleted fill had closed is not a list that is out: deleted-fills, and fill once it is booked again', async () => {
    const { m, book } = await bookedThenDeleted()
    expect(await m.send()).toEqual(none('deleted-fills'))
    await book(60, '33.00')
    await m.w.repos.runRepo.updateStatus(m.id, 'paused')
    expect(await m.resume()).toMatchObject({ kind: 'resumed', today: { kind: 'fill', fills: [{ side: 'sell', shares: 60, price: 330_000n }] } })
  })

  test('an open row of the day answers already-out before the fill rule', async () => {
    const { m } = await bookedThenDeleted()
    await m.w.repos.orderRepo.insertMany([{ runId: m.id, tradeDate: TODAY, kind: 'buy_loc', bucketIdx: 2, limitPrice: 306_000n, shares: 1, status: 'open' }])
    expect(await m.send()).toEqual(none('already-out'))
  })

  test('the 07:30 job of that day plans nothing for it either; the next morning plans', async () => {
    const m = await deletedFills({ rows: 'none', time: '06:00' })
    m.clock.at = nyAt('07:30')
    await runMorningPipeline(m.deps)
    expect(m.orders()).toEqual([])
    expect(m.w.f.notifications.filter((n) => n.runId === m.id && n.text.startsWith(`Run #${m.id} TQQQ\n`))).toHaveLength(1)
    m.clock.at = nyAt('07:30', TOMORROW)
    await runMorningPipeline(m.deps)
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })

  test('no checked close: no-close', async () => {
    const m = await mrSplit({ rows: 'none' })
    m.deps.fetchLastClose = async () => ({ date: '2027-02-01', close: NEW })
    expect(await m.send()).toEqual(none('no-close'))
    expect(m.orders()).toEqual([])
  })

  test('a split open on a run that is still active: split-open', async () => {
    const m = await recorded({ rows: 'none' })
    expect(await m.send()).toEqual(none('split-open'))
    expect(m.orders()).toEqual([])
  })

  test('the same after "no split", when another split is open and today\'s rows are voided', async () => {
    const m = await recorded()
    await m.pass()
    await m.answer({ kind: 'none' })
    await m.w.repos.runRepo.updateStatus(m.id, 'active')
    await m.w.repos.splitEventRepo.put({
      runId: m.id, effectiveOn: '2027-01-11', found: 'jump', numerator: null, denominator: null, seen: null, was: 'active', openedAt: 1,
      toldAt: null, askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null,
    })
    expect(await m.send()).toEqual(none('split-open'))
    expect(m.rowStates()).toEqual([['cancelled', 'split'], ['cancelled', 'split']])
  })

  const cancel = (m: MrSplit, kind: 'buy_loc' | 'sell_loc', reason: string) => (
    m.w.repos.orderRepo.setStatus(m.orders().find((o) => o.kind === kind)!.id, 'cancelled', reason)
  )

  /** He cancels the buy by hand, then the split is recorded, which voids the sell, and he answers with figures. */
  async function answeredOver(reason: string) {
    const m = await recorded()
    await cancel(m, 'buy_loc', reason)
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    return m
  }

  test.each(['other', 'stale-price', 'strategy-change'])('after figures a row he cancelled by hand (%s) stops no new list, which a second send finds out', async (reason) => {
    const m = await answeredOver(reason)
    expect(await m.send(true)).toEqual(SENT)
    expect(listed(m)).toHaveLength(1)
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
    expect(await m.send(true)).toEqual(none('already-out'))
    expect(listed(m)).toHaveLength(1)
  })

  test('after figures a row he marked filled at the broker still stops it: the books miss that fill', async () => {
    const m = await answeredOver('broker-filled')
    expect(await m.send(true)).toEqual(none('blocked'))
    expect(listed(m)).toEqual([])
    expect(m.orders()).toHaveLength(2)
  })

  test('with no list owed, rows cancelled by hand stop it, and the reply does not say that orders are out', async () => {
    const m = await mrSplit()
    await cancel(m, 'buy_loc', 'other')
    await cancel(m, 'sell_loc', 'other')
    await m.w.repos.runRepo.updateStatus(m.id, 'paused')
    expect(await m.resume()).toEqual({ kind: 'resumed', today: none('blocked') })
    expect(listed(m)).toEqual([])
  })

  test('a closed run and an unknown one are inactive', async () => {
    const m = await mrSplit()
    await m.w.repos.runRepo.updateStatus(m.id, 'closed')
    expect(await m.send()).toEqual(none('inactive'))
    m.w.f.runs.length = 0
    expect(await m.send()).toEqual(none('inactive'))
  })
})

describe('the routes, when he cancelled today\'s only order by hand before the split', () => {
  test('the answer with figures sends one new list', async () => {
    const x = allWorld('10:00')
    const run = await x.run('mr')
    x.stored()
    await x.w.repos.orderRepo.insertMany([{ runId: run.id, tradeDate: SPLIT_DAY, kind: 'sell_loc', bucketIdx: 0, limitPrice: 1_321_000n, shares: 30, status: 'open' }])
    const [order] = await x.w.repos.orderRepo.listForRun(run.id, SPLIT_DAY)
    expect((await x.req('POST', `/mr/runs/${run.id}/orders/${order!.id}/cancel`, { reason: 'other' })).status).toBe(200)
    x.provider.close = HALVED
    x.provider.listed = [SPLIT]
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    const res = await x.req('POST', `/runs/${run.id}/split-answers`, { effectiveOn: SPLIT_DAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 })
    expect(res.body.today).toEqual(SENT)
    expect((await x.w.repos.orderRepo.listForRun(run.id, SPLIT_DAY)).filter((o) => o.status === 'open').length).toBeGreaterThan(0)
  })
})
