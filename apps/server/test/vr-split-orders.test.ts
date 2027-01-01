import { describe, expect, test } from 'bun:test'
import { deleteVrFill } from '../src/domain/vr/booking'
import { quietConsole } from './split-events-fixture'
import { DUE, TODAY, vrSplitFixture, type VrSplitFixture } from './vr-split-fixture'

quietConsole()

const SENT = { kind: 'sent', same: false } as const
const SAME = { kind: 'sent', same: true } as const
const SAME_LINE = 'Nothing changed. Place again only what you cancelled.'
const NEXT = '2027-02-11'

const ladders = (x: VrSplitFixture) => x.sent.filter((s) => s.includes('VR cycle'))
const waits = async (x: VrSplitFixture) => (await x.event()).ordersWait
const waiting = (x: VrSplitFixture, filledOn: string) => x.repos.vrPendingRepo.insertMany([{
  runId: x.runId, captureId: 1, side: 'buy', shares: 1, price: 756_600n, fee: null, filledOn, dateRead: true, dupPrice: null, orderPrice: null,
}])

/** Stopped by the recorded 2 for 1 and answered with its figures. */
async function answered(o: Parameters<typeof vrSplitFixture>[0] = {}) {
  const x = await vrSplitFixture(o)
  x.market.close = 604_000n
  x.w.recorded()
  await x.pause()
  await x.confirm()
  return x
}

describe('one ladder after a split, and none twice (N8)', () => {
  test('nothing before his resume, one ladder after it, none by the passes after', async () => {
    const x = await vrSplitFixture()
    x.run().status = 'paused'
    x.w.recorded()
    await x.pause()
    await x.confirm()
    expect(await x.send()).toEqual({ kind: 'none', why: 'inactive' })
    await x.morning()
    expect(x.sent).toEqual([])
    expect(await x.resume()).toEqual({ kind: 'resumed', today: SENT })
    x.moveTo(NEXT)
    await x.pause()
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
  })

  test('a record after a ladder went out sends no second one', async () => {
    const x = await vrSplitFixture()
    x.w.jump()
    await x.pause()
    await x.edited()
    expect(await x.send()).toEqual(SENT)
    x.w.recorded()
    await x.pause()
    expect(x.run().status).toBe('active')
    expect(await waits(x)).toBe(false)
    await x.morning()
    x.moveTo(NEXT)
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
  })

  test('a fill of today: no ladder, and the next morning sends it once in mid-cycle', async () => {
    const x = await answered()
    await x.fill('sell', 1, TODAY, 1_000_000n)
    expect(await x.send()).toMatchObject({ kind: 'fill', fills: [{ side: 'sell', shares: 1, price: 1_000_000n, waiting: false }], numerator: 2, denominator: 1 })
    expect(x.sent).toEqual([])
    expect(await waits(x)).toBe(true)
    await x.morning()
    expect(x.sent).toEqual([])
    x.moveTo(NEXT)
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    // The sale counts: one share less is offered on the first sell rung.
    expect(x.sent[0]).toContain('65 sh @ $51.17')
    expect(await waits(x)).toBe(false)
    await x.morning()
    x.moveTo('2027-02-12')
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
  })

  test('a fill waiting in Pending does the same, and the voided rungs are scaled once', async () => {
    const x = await answered()
    await waiting(x, TODAY)
    const out = await x.send()
    expect(out).toMatchObject({ kind: 'fill', fills: [{ side: 'buy', shares: 1, price: 756_600n, waiting: true }], numerator: 2, denominator: 1 })
    // The ladder as he placed it, before his answer: 1 share at 75.66, which is 2 at 37.83 after the 2 for 1.
    const voided = out.kind === 'fill' ? out.voided : []
    expect(voided[0]).toEqual({ side: 'buy', type: 'limit', shares: 1, price: 756_600n, then: { shares: 2, price: 378_300n } })
    expect(voided.map((o) => [o.side, o.shares])).toEqual([['buy', 1], ['buy', 1], ['sell', 33], ['sell', 33]])
    expect(await waits(x)).toBe(true)
    x.f.vr.pending.length = 0
    x.moveTo(NEXT)
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('a plain Resume after an answer of an earlier day lists the ladder as it is, not scaled again', async () => {
    const x = await vrSplitFixture()
    x.run().status = 'paused'
    x.w.recorded()
    await x.pause()
    await x.confirm()
    x.moveTo(NEXT, '10:00')
    await waiting(x, NEXT)
    const out = await x.resume()
    expect(out).toMatchObject({ kind: 'resumed', today: { kind: 'fill', numerator: null, denominator: null } })
    const voided = out.kind === 'resumed' && out.today.kind === 'fill' ? out.today.voided : []
    expect(voided[0]).toEqual({ side: 'buy', type: 'limit', shares: 2, price: 378_300n, then: null })
  })

  test('after "no split" a fill stops nothing and the message begins with the "nothing changed" line', async () => {
    const x = await vrSplitFixture()
    x.w.jump()
    await x.pause()
    await x.fill('sell', 1, TODAY)
    await waiting(x, TODAY)
    await x.noSplit()
    expect(await x.send()).toEqual(SAME)
    expect(x.sent).toHaveLength(1)
    expect(x.sent[0]).toStartWith(SAME_LINE + '\n')
  })

  test('an old "no split" stops nothing of the fill rule: his Resume the next day is an ordinary one', async () => {
    const x = await vrSplitFixture()
    x.run().status = 'paused'
    x.w.jump()
    await x.pause()
    await x.noSplit()
    x.moveTo(NEXT, '10:00')
    await waiting(x, NEXT)
    expect(await x.resume()).toMatchObject({ kind: 'resumed', today: { kind: 'fill' } })
    expect(x.sent).toEqual([])
  })

  /** A fill of today is booked before the split is found; he deletes it and answers with figures. */
  async function afterDeletedFills(o: Parameters<typeof vrSplitFixture>[0] = {}) {
    const x = await vrSplitFixture(o)
    x.market.close = 604_000n
    const id = await x.fill('buy', 1, TODAY, 604_000n)
    x.w.recorded()
    await x.pause()
    expect((await x.event()).hadFills).toBe(true)
    await deleteVrFill((await x.repos.vrRunRepo.get(x.runId))!, id, { repos: x.repos, today: TODAY })
    await x.confirm()
    return x
  }

  test('figures after deleted fills: nothing that day, also at 07:30 of that day; the next trading morning the ladder, once', async () => {
    const x = await afterDeletedFills()
    expect(await x.send()).toEqual({ kind: 'none', why: 'deleted-fills' })
    expect(await waits(x)).toBe(true)
    await x.morning()
    expect(ladders(x)).toEqual([])
    expect(await waits(x)).toBe(true)
    x.moveTo(NEXT)
    await x.morning()
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('figures after deleted fills with a step due: no roll that day, the next morning rolls', async () => {
    const x = await afterDeletedFills({ start: DUE })
    expect(await x.send()).toEqual({ kind: 'none', why: 'deleted-fills' })
    await x.morning()
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(1)
    expect(ladders(x)).toEqual([])
    // Said once that day.
    expect(x.sent).toHaveLength(1)
    expect(x.sent[0]).toStartWith(`VR run #${x.runId} TQQQ\n`)
    x.moveTo(NEXT)
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(2)
    expect(ladders(x)).toHaveLength(1)
  })

  test('a failed send keeps orders_wait, and the next job sends', async () => {
    const x = await answered()
    await waiting(x, TODAY)
    await x.send()
    x.f.vr.pending.length = 0
    const insert = x.repos.notificationRepo.insert
    x.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    x.moveTo(NEXT)
    await x.morning()
    expect(await waits(x)).toBe(true)
    x.repos.notificationRepo.insert = insert
    await x.morning()
    expect(await waits(x)).toBe(false)
    expect(x.f.notifications).toHaveLength(1)
  })

  test('no close: orders_wait, and the next job sends', async () => {
    const x = await answered()
    x.market.close = null
    expect(await x.send()).toEqual({ kind: 'none', why: 'no-close' })
    expect(await waits(x)).toBe(true)
    await x.morning()
    expect(x.sent).toEqual([])
    x.market.close = 604_000n
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('a pending split: the job of the same day sends once the split is recorded', async () => {
    const x = await vrSplitFixture()
    x.w.pending()
    await x.pause()
    await x.confirm()
    await x.send()
    await x.morning()
    expect(x.sent).toEqual([])
    x.f.pendingSplits.length = 0
    x.w.recorded()
    await x.morning()
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('the morning of a due step clears the mark with its cycle message', async () => {
    const x = await answered({ start: DUE, time: '16:05' })
    await x.repos.splitEventRepo.setOrdersWait(x.runId, TODAY, true)
    x.moveTo(NEXT)
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(2)
    expect(x.f.vr.cycles[1]).toMatchObject({ seq: 2, prevClose: 604_000n })
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })
})
