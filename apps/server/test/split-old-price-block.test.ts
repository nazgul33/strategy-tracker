// A price of the split's day that does not fit a split the run counts, fetched or kept after the record: the run is blocked, told, and sent nothing.
import { describe, expect, it } from 'bun:test'
import { prevTradingDay } from '@st/calendar'
import { roundDiv } from '@st/core/money'
import { quietConsole } from './split-events-fixture'
import {
  FORWARD, NOT_SENT, REVERSE, SENT, THREE_FOR_TWO, detail, found, jumps, lists, newClose, newLists, none, price, ratio, record, resume, sentOnOld,
} from './split-old-price-fixture'
import { CLOSE, HALVED, PREV, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

quietConsole()

const MISFIT = 'does not fit the split this run counts'
const DAY_MESSAGES = ['Cancel at your broker', 'Infinite Buying orders', 'waits for a price', NOT_SENT]
const told = (x: AllWorld) => x.sent.filter((s) => s.text.includes(MISFIT)).map((s) => s.text)
const noSplit = (x: AllWorld, id: number) => x.req('POST', `/ib/runs/${id}/corrections`, { kind: 'none', effectiveOn: TODAY })
const passes = async (x: AllWorld) => {
  for (const hm of ['11:30', '12:00', '13:00', '14:00']) await x.ib(hm, 'retry')
  await x.ib('15:00', 'final')
}

/** `sentOnOld`, the split recorded with the price source still in the old terms, and the Resume. */
async function blocked(split = SPLIT) {
  const s = await sentOnOld()
  await record(s.x, split, CLOSE)
  expect(await resume(s.x, s.run.id)).toEqual(none('blocked'))
  return s
}

describe('a price from before a split the run counts', () => {
  it.each([
    [FORWARD.name, FORWARD.split, '60.05'], [THREE_FOR_TWO.name, THREE_FOR_TWO.split, '80.0667'], [REVERSE.name, REVERSE.split, '1201.00'],
  ])('%s: blocked with the reason, told once, and never sent a list on it', async (_name, split, shown) => {
    const { x, run } = await blocked(split)
    await passes(x)
    expect([price(x), newLists(x), lists(x).length, await x.status(run.id)]).toEqual([CLOSE, [], 1, 'active'])
    const now = await detail(x, run.id)
    expect([now.plan.blocked, now.plan.orders]).toEqual(['price-old-terms', []])
    expect(now.plan.splitBlock).toEqual({
      kind: 'price-old-terms', effectiveOn: TODAY, ratioNum: split.numerator, ratioDen: split.denominator,
      lastClose: String(newClose(split)), price: String(CLOSE),
    })
    expect(told(x)).toEqual([expect.stringContaining(`No orders yet today (${TODAY}): the price of today (120.10) ${MISFIT} (last close ${shown}).`)])
    expect(x.sent.at(-1)!.text).toContain(NOT_SENT)
    expect(jumps(x)).toEqual([])
    expect(await found(x, run.id)).toEqual(['recorded'])
  })

  it('a message no chat got is sent by the next pass', async () => {
    const { x } = await blocked()
    const send = x.deps.send
    x.deps.send = async () => { throw new Error('chat down') }
    await x.ib('11:30', 'retry')
    expect(told(x)).toEqual([])
    x.deps.send = send
    for (const hm of ['12:00', '12:30']) await x.ib(hm, 'retry')
    expect(told(x)).toHaveLength(1)
  })

  it('his own entry while the price source lags: the day sent on it is cancelled, and no other list goes out', async () => {
    const { x, run } = await sentOnOld()
    expect((await x.req('POST', `/ib/runs/${run.id}/splits`, { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    await x.ib('11:30', 'retry')
    expect([price(x), newLists(x), lists(x).length]).toEqual([CLOSE, [], 1])
    expect(x.sent.filter((s) => s.text.includes('Cancel at your broker'))).toHaveLength(1)
    expect((await detail(x, run.id)).plan.blocked).toBe('price-old-terms')
    expect(told(x)).toHaveLength(1)
  })
})

describe('his "No split" on such a day', () => {
  const sentOnTrue = async (x: AllWorld, id: number) => {
    const res = await noSplit(x, id)
    expect([res.status, res.body.today.kind]).toEqual([201, 'sent'])
    const now = await detail(x, id)
    expect([await x.status(id), now.books.shares, now.plan.blocked, price(x)]).toEqual(['active', 30, null, CLOSE])
    expect(newLists(x)).toHaveLength(1)
  }

  it('on the card while the run is paused: the list goes out at once', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, CLOSE)
    x.setClock('11:00')
    await sentOnTrue(x, run.id)
  })

  it('after a Resume left the day blocked: the list goes out at once', async () => {
    const { x, run } = await blocked()
    await x.ib('11:30', 'retry')
    await sentOnTrue(x, run.id)
  })

  it('on his own wrong entry, once the entry\'s answer is taken back', async () => {
    const { x, run } = await sentOnOld()
    const entered = await x.req('POST', `/ib/runs/${run.id}/splits`, { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 })
    expect((await noSplit(x, run.id)).body).toEqual({ error: 'ib-split-answered' })
    expect((await x.req('DELETE', `/ib/runs/${run.id}/corrections/${entered.body.id}`)).status).toBe(204)
    await sentOnTrue(x, run.id)
  })

  it('answered before the record: the record blocks nothing, and the run keeps its list on the true price', async () => {
    const x = allWorld()
    const run = await x.run('ib')
    x.stored()
    x.provider.price = CLOSE
    await x.ib('04:31')
    x.w.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: TODAY, numerator: 2, denominator: 1 }])
    await x.ib('09:30', 'retry')
    x.setClock('09:45')
    await noSplit(x, run.id)
    x.setClock('10:45')
    await record(x, SPLIT, CLOSE)
    x.setClock('11:00')
    expect((await x.req('POST', `/ib/runs/${run.id}/split-confirm-none`)).body.today.kind).toBe('sent')
    await x.ib('11:30', 'retry')
    const now = await detail(x, run.id)
    expect([now.books.shares, now.plan.blocked, now.plan.splitBlock, price(x)]).toEqual([30, null, null, CLOSE])
    expect(told(x)).toEqual([])
  })
})

describe('a jump of an earlier day on a run that counts a split of today', () => {
  it('"No split" on it is stored on that day: today\'s split stays counted, and the list goes out', async () => {
    const x = allWorld()
    const run = await x.run('ib')
    x.stored()
    x.setClock('04:00')
    await record(x, SPLIT, null)
    await resume(x, run.id, '04:10')
    // the close of two days before, left as it was: against the one of the day before it is a jump nothing has answered
    x.w.close(prevTradingDay(PREV), CLOSE)
    x.provider.price = HALVED
    await x.ib('04:31')
    const blocked = (await detail(x, run.id)).plan
    expect([blocked.blocked, blocked.splitBlock.effectiveOn, jumps(x).length]).toEqual(['split-jump', PREV, 1])

    x.setClock('04:40')
    const res = await x.req('POST', `/ib/runs/${run.id}/corrections`, { kind: 'none', effectiveOn: PREV })
    expect([res.status, res.body.today.kind]).toEqual([201, 'sent'])
    const now = await detail(x, run.id)
    expect([now.plan.blocked, now.books.shares]).toEqual([null, 60])
    const stored = (await x.req('GET', `/ib/runs/${run.id}/corrections`)).body
    expect(stored.map((c: { kind: string; effectiveOn: string }) => [c.kind, c.effectiveOn])).toEqual([['none', PREV]])
    expect(x.sent.at(-1)!.text).toContain('Infinite Buying orders')
  })
})

describe('MR and VR on the ticker', () => {
  it.each(['mr', 'vr'] as const)('%s: the stale price is no second jump, and the run is paused by the record only', async (kind) => {
    const x = allWorld()
    const other = await x.run(kind)
    const ib = await x.run('ib')
    x.stored()
    x.provider.price = CLOSE
    await x.ib('04:31')
    x.setClock('10:45')
    await record(x, SPLIT, CLOSE)
    const answer = { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 }
    expect((await x.req('POST', `/runs/${other.id}/split-answers`, answer)).status).toBe(201)
    await resume(x, ib.id)
    for (const hm of ['11:30', '12:00']) await x.ib(hm, 'retry')
    await x.look()
    for (const run of [other, ib]) expect([await x.status(run.id), await found(x, run.id)]).toEqual(['active', ['recorded']])
    expect([price(x), jumps(x)]).toEqual([CLOSE, []])
  })
})

// The provider records one ratio for today and then another. The price stored under the first is dropped whatever it is judged to be.
describe('an amended ratio', () => {
  const answer = async (first: number, second: number, now: bigint) => {
    const { x, run } = await sentOnOld()
    await record(x, ratio(first, 1), newClose(ratio(first, 1)))
    await resume(x, run.id)
    expect(price(x)).toBe(newClose(ratio(first, 1)))
    x.setClock('11:15')
    await record(x, ratio(second, 1), now)
    const before = newLists(x).length
    const res = await resume(x, run.id, '11:20')
    return { x, run, res, sentNow: newLists(x).length - before }
  }

  it.each([[2, 3], [3, 2], [2, 4]])('%i-for-1 to %i-for-1: the price is asked for again, and the list is on the new one', async (first, second) => {
    const now = newClose(ratio(second, 1))
    const { x, run, res, sentNow } = await answer(first, second, now)
    expect([res, sentNow, price(x)]).toEqual([SENT, 1, now])
    expect((await detail(x, run.id)).books.shares).toBe(30 * second)
    expect(jumps(x)).toEqual([])
  })

  // A price source still on the first ratio. Between ratios less than about 1.7 times apart neither test can tell, which is a known limit.
  const middle = roundDiv(CLOSE, 2n)
  it.each([['above the middle', middle + 100n], ['at the middle', middle], ['just below it', middle - 100n]])(
    '2-for-1 to 4-for-1 with a price on the first ratio, %s: blocked with the reason, no jump note, no buttons', async (_where, stale) => {
      const { x, run, res, sentNow } = await answer(2, 4, stale)
      const before = newLists(x).length
      await passes(x)
      expect([res, sentNow, newLists(x).length - before]).toEqual([none('blocked'), 0, 0])
      expect((await detail(x, run.id)).plan.blocked).toBe('price-old-terms')
      expect(x.sent.filter((s) => s.text.includes(MISFIT)).map((s) => s.buttons)).toEqual([[]])
      expect(jumps(x)).toEqual([])
    })

  // Its answer closes every jump near the day, so no jump note stands for it: it keeps the day it was sent.
  it('beside such a run, one that answered "No split" gets no note and keeps its sent day', async () => {
    const x = allWorld()
    const counting = await x.run('ib', 'TQQQ', 'x-TQQQ')
    const denying = await x.run('ib', 'TQQQ', 'y-TQQQ')
    x.stored()
    x.provider.price = CLOSE
    await x.ib('04:31')
    x.setClock('10:45')
    await record(x, SPLIT, middle)
    await resume(x, counting.id)
    await noSplit(x, denying.id)
    x.setClock('11:15')
    await record(x, ratio(4, 1), middle)
    const from = x.sent.length
    await resume(x, counting.id, '11:20')
    await passes(x)
    expect((await detail(x, counting.id)).plan.blocked).toBe('price-old-terms')
    const theirs = await detail(x, denying.id)
    expect([theirs.plan.blocked, theirs.sent, theirs.books.shares]).toEqual([null, 'same', 30])
    expect(x.sent.slice(from).filter((s) => s.text.includes(denying.name))).toEqual([])
    expect(jumps(x)).toEqual([])
  })

  it('a run that answered "No split" keeps its sent day: nothing is cancelled or sent again', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, CLOSE)
    x.setClock('11:00')
    await noSplit(x, run.id)
    const sent = x.sent.length
    const cancels = x.w.f.ib.cancels.length
    x.setClock('11:15')
    await record(x, ratio(3, 1), CLOSE + 30_000n)
    for (const hm of ['11:30', '12:00']) await x.ib(hm, 'retry')
    await x.ib('15:00', 'final')
    expect(x.sent.slice(sent).filter((s) => s.text.includes('Cancel at your broker') || s.text.includes('Infinite Buying orders'))).toEqual([])
    expect([x.w.f.ib.cancels.length, price(x)]).toEqual([cancels, CLOSE + 30_000n])
  })

  it.each([['answering', CLOSE + 30_000n], ['down', null]])(
    'two amendments before a price is stored again, the price source %s: the run that answered "No split" keeps its day', async (_source, later) => {
      const { x, run } = await sentOnOld()
      await record(x, SPLIT, CLOSE)
      x.setClock('11:00')
      await noSplit(x, run.id)
      const sent = x.sent.length
      const cancels = x.w.f.ib.cancels.length
      x.setClock('11:15')
      await record(x, ratio(3, 1), later)
      expect(price(x)).toBeNull()
      x.setClock('11:20')
      await record(x, ratio(4, 1), later)
      await passes(x)
      expect(x.sent.slice(sent).filter((s) => [...DAY_MESSAGES, MISFIT].some((words) => s.text.includes(words)))).toEqual([])
      expect(x.w.f.ib.cancels.length).toBe(cancels)
    })
})
