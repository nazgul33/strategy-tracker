import { describe, expect, test } from 'bun:test'
import { quietConsole } from './split-events-fixture'
import { DUE, NEXT, TODAY, answered, ladders, vrSplitFixture, waiting, waits, type VrSplitFixture } from './vr-split-fixture'

quietConsole()

describe('a due step on a day with a fill does not roll', () => {
  const ROLL_NEXT = async (x: VrSplitFixture) => {
    expect([x.sent, x.f.vr.cycles.length]).toEqual([[], 1])
    x.f.vr.pending.length = 0
    x.moveTo(NEXT)
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(2)
    expect(ladders(x)).toHaveLength(1)
  }

  test('a booked sale: the reply names it, the voided rungs and the ratio, and the next morning rolls', async () => {
    const x = await answered({ start: DUE })
    await x.fill('sell', 66, TODAY, 511_700n)
    const out = await x.send()
    expect(out).toMatchObject({ kind: 'fill', fills: [{ side: 'sell', shares: 66, price: 511_700n, waiting: false }], numerator: 2, denominator: 1 })
    expect(out.kind === 'fill' && out.voided.map((o) => [o.side, o.shares, o.then?.shares])).toEqual([
      ['buy', 1, 2], ['buy', 1, 2], ['sell', 33, 66], ['sell', 33, 66],
    ])
    await ROLL_NEXT(x)
  })

  test('a waiting fill: the same reply, not a bare "step due"', async () => {
    const x = await answered({ start: DUE })
    await waiting(x, TODAY)
    expect(await x.send()).toMatchObject({ kind: 'fill', fills: [{ side: 'buy', shares: 1, waiting: true }], numerator: 2, denominator: 1 })
    await ROLL_NEXT(x)
  })

  test('after "no split" a fill stops no step', async () => {
    const x = await vrSplitFixture({ start: DUE })
    x.w.jump()
    await x.pause()
    await x.fill('sell', 1, TODAY)
    await x.noSplit()
    expect(await x.send()).toEqual({ kind: 'sent', same: false })
    expect(x.f.vr.cycles).toHaveLength(2)
  })

  test('no close: "no-close" and no warning of a skipped morning', async () => {
    const x = await answered({ start: DUE })
    x.market.close = null
    expect(await x.send()).toEqual({ kind: 'none', why: 'no-close' })
    expect([x.sent, x.f.vr.cycles.length]).toEqual([[], 1])
    expect(await waits(x)).toBe(true)
    x.market.close = 604_000n
    x.moveTo(NEXT)
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(2)
    expect(await waits(x)).toBe(false)
  })
})

describe('the morning run on a due day with a fill', () => {
  test('after his answer of today it stays back, as the reply said, and rolls the next morning', async () => {
    const x = await answered({ start: DUE })
    await x.fill('sell', 66, TODAY, 511_700n)
    expect(await x.send()).toMatchObject({ kind: 'fill' })
    await x.morning()
    expect([x.sent, x.f.vr.cycles.length]).toEqual([[], 1])
    x.moveTo(NEXT)
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(2)
    expect(ladders(x)).toHaveLength(1)
  })

  test('with no split closed today it rolls as on any morning', async () => {
    const x = await vrSplitFixture({ start: DUE })
    await x.fill('sell', 1, TODAY)
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(2)
    expect(ladders(x)).toHaveLength(1)
  })

  test('after a "no split" of today it rolls', async () => {
    const x = await vrSplitFixture({ start: DUE })
    x.w.jump()
    await x.pause()
    await x.fill('sell', 1, TODAY)
    await x.noSplit()
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(2)
  })

  test('a waiting fill after his answer is still named by the held message', async () => {
    const x = await answered({ start: DUE })
    await waiting(x, TODAY)
    await x.morning()
    expect(x.f.vr.cycles).toHaveLength(1)
    expect(x.sent).toHaveLength(1)
    expect(x.sent[0]).toContain('screenshot fills waiting to be confirmed: 1')
  })
})

describe('a plain Resume of a run that never had a split', () => {
  const BLOCKED = { kind: 'resumed', today: { kind: 'none', why: 'blocked' } } as const
  async function pausedByHim() {
    const x = await vrSplitFixture()
    x.run().status = 'paused'
    return x
  }
  const noneFollows = async (x: VrSplitFixture) => {
    x.market.close = 1_201_000n
    x.moveTo(NEXT)
    await x.morning()
    expect(x.sent).toEqual([])
  }

  test('with no close: nothing was voided, so no order is promised', async () => {
    const x = await pausedByHim()
    x.market.close = null
    expect(await x.resume()).toEqual(BLOCKED)
    await noneFollows(x)
  })

  test('with a fill of today: the same', async () => {
    const x = await pausedByHim()
    await x.fill('sell', 1, TODAY)
    expect(await x.resume()).toEqual(BLOCKED)
    await noneFollows(x)
  })

  test('with a send that records nothing: failed, and nothing is marked to send it later', async () => {
    const x = await pausedByHim()
    const insert = x.repos.notificationRepo.insert
    const send = x.deps.send
    x.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    x.deps.send = async () => { throw new Error('telegram down') }
    expect(await x.resume()).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'failed' } })
    x.repos.notificationRepo.insert = insert
    x.deps.send = send
    await noneFollows(x)
  })
})
