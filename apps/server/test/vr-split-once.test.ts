import { describe, expect, test } from 'bun:test'
import { quietConsole } from './split-events-fixture'
import { NEXT, TODAY, answered, ladders, vrSplitFixture, waiting, waits, type VrSplitFixture } from './vr-split-fixture'

quietConsole()

const FAILED = { kind: 'none', why: 'failed' } as const

/** Answered, and the ladder kept back by a waiting fill that is gone again: the mark stands on NEXT, when nothing stops. */
async function marked() {
  const x = await answered()
  await waiting(x, TODAY)
  await x.send()
  expect(await waits(x)).toBe(true)
  x.f.vr.pending.length = 0
  x.moveTo(NEXT)
  return x
}

/** `step` runs inside the first close fetch from now on, as the recorder's step does; the fetch then answers, or fails. */
function insideNextFetch(x: VrSplitFixture, step: () => Promise<unknown>, then: 'answers' | 'fails') {
  const fetch = x.deps.fetchLastClose
  let first = true
  x.deps.fetchLastClose = async (ticker) => {
    if (!first) return fetch(ticker)
    first = false
    await step()
    if (then === 'fails') throw new Error('provider down')
    return fetch(ticker)
  }
}

describe('a ladder is never lost', () => {
  test('his answer with figures marks the ladder in its own write: with no send after it, the next morning sends it', async () => {
    const x = await answered()
    expect(await waits(x)).toBe(true)
    x.moveTo(NEXT)
    await x.morning()
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('a send that records nothing right after his answer is marked and said, and the next morning sends it', async () => {
    const x = await answered()
    const insert = x.repos.notificationRepo.insert
    const send = x.deps.send
    x.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    x.deps.send = async () => { throw new Error('telegram down') }
    expect(await x.send()).toEqual(FAILED)
    expect(await waits(x)).toBe(true)
    x.repos.notificationRepo.insert = insert
    x.deps.send = send
    x.moveTo(NEXT)
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('a send that throws is marked and said the same way', async () => {
    const x = await answered()
    const chats = x.deps.allowedChatIds
    x.deps.allowedChatIds = null as unknown as string[]
    expect(await x.send()).toEqual(FAILED)
    expect(await waits(x)).toBe(true)
    x.deps.allowedChatIds = chats
    x.moveTo(NEXT)
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
  })

  test('a recorded ladder whose day notice cannot be written went out all the same', async () => {
    const x = await answered()
    x.repos.vrDayNoticeRepo.put = async () => { throw new Error('db down') }
    expect(await x.send()).toEqual({ kind: 'sent', same: false })
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('a mark on an older event is a mark: the morning sends', async () => {
    const x = await marked()
    await x.repos.splitEventRepo.open({
      runId: x.runId, effectiveOn: NEXT, found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1,
    })
    await x.repos.splitEventRepo.close(x.runId, NEXT, { at: 2, closedBy: 'gone', activate: true })
    expect((await x.events()).map((e) => e.ordersWait)).toEqual([true, false])
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect((await x.events()).map((e) => e.ordersWait)).toEqual([false, false])
  })
})

describe('a ladder never goes twice', () => {
  test('two morning runs at once', async () => {
    const x = await marked()
    await Promise.all([x.morning(), x.morning()])
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('the recorder\'s step inside the morning\'s close fetch', async () => {
    const x = await marked()
    insideNextFetch(x, x.send, 'answers')
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
    expect(await waits(x)).toBe(false)
  })

  test('the recorder\'s step sends and the morning\'s own fetch then fails: no new mark', async () => {
    const x = await marked()
    insideNextFetch(x, x.send, 'fails')
    await x.morning()
    expect(await waits(x)).toBe(false)
    x.moveTo('2027-02-12')
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
  })

  test('the caller that lost the mark says the orders are out', async () => {
    const x = await marked()
    insideNextFetch(x, x.morning, 'answers')
    expect(await x.send()).toEqual({ kind: 'none', why: 'already-out' })
    expect(ladders(x)).toHaveLength(1)
  })

  test('the ladder that follows his answer takes the mark with it', async () => {
    const x = await vrSplitFixture()
    x.w.jump()
    await x.pause()
    await x.edited()
    expect(await x.send()).toEqual({ kind: 'sent', same: false })
    expect(await waits(x)).toBe(false)
    await x.morning()
    expect(ladders(x)).toHaveLength(1)
  })

  test('"no split" marks nothing: his orders stand', async () => {
    const x = await vrSplitFixture()
    x.w.jump()
    await x.pause()
    await x.noSplit()
    expect(await waits(x)).toBe(false)
  })
})
