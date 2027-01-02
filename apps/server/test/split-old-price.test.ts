// A price stored for the split's day in the terms from before the split, through the wiring: the record drops it, and the next look asks again.
import { describe, expect, it } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { pauseRunOf } from '../src/domain/split-open'
import { quietConsole } from './split-events-fixture'
import {
  FORWARD, NEW_LIST, REVERSE, SENT, THREE_FOR_TWO, detail, found, jumps, lists, newClose, newLists, none, price, ratio, record, resume, sentOnOld,
} from './split-old-price-fixture'
import { CLOSE, HALVED, PREV, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

quietConsole()

describe('a price in the old terms, stored before the split was recorded', () => {
  it.each([FORWARD, THREE_FOR_TWO, REVERSE])('$name recorded later: the Resume sends on a new price', async (c) => {
    const { x, run } = await sentOnOld()
    await record(x, c.split, c.price)
    expect([await x.status(run.id), price(x)]).toEqual(['paused', null])

    expect(await resume(x, run.id)).toEqual(SENT)
    expect([price(x), newLists(x).length]).toEqual([c.price, 1])
    const now = await detail(x, run.id)
    expect([now.books.shares, now.plan.blocked]).toEqual([c.shares, null])
    expect(await found(x, run.id)).toEqual(['recorded'])
    expect(jumps(x)).toEqual([])
  })

  it.each([FORWARD, THREE_FOR_TWO])('$name the owner enters does the same, in the list sent at once', async (c) => {
    const { x, run } = await sentOnOld()
    x.provider.price = c.price
    const res = await x.req('POST', `/ib/runs/${run.id}/splits`, { effectiveOn: TODAY, ratioNum: c.split.numerator, ratioDen: c.split.denominator })
    expect(res.status).toBe(201)
    expect([price(x), newLists(x).length]).toEqual([c.price, 1])
    expect((await detail(x, run.id)).books.shares).toBe(c.shares)
    expect(jumps(x)).toEqual([])
  })

  it.each([FORWARD, THREE_FOR_TWO])('$name due, then recorded: the first list of the day is on the new price', async (c) => {
    const x = allWorld()
    const run = await x.run('ib')
    x.stored()
    x.w.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: TODAY, numerator: c.split.numerator, denominator: c.split.denominator }])
    x.provider.price = CLOSE
    await x.ib('04:31')
    expect([price(x), lists(x).length, await x.status(run.id)]).toEqual([CLOSE, 0, 'paused'])

    x.setClock('10:45')
    await record(x, c.split, c.price)
    expect(await resume(x, run.id)).toEqual(SENT)
    expect([price(x), lists(x).length]).toEqual([c.price, 1])
    expect(jumps(x)).toEqual([])
  })

  it('a price already in the new terms is kept, and none is asked for', async () => {
    const x = allWorld()
    const run = await x.run('ib')
    x.stored()
    x.provider.price = HALVED
    await x.ib('04:31')
    const row = x.w.f.ib.refs[0]
    x.setClock('10:45')
    // a fetched price would show
    await record(x, SPLIT, 590_000n)
    expect(await resume(x, run.id)).toEqual(SENT)
    expect([price(x), x.w.f.ib.refs]).toEqual([HALVED, [row!]])
  })

  it('no price can be fetched after the drop: nothing is sent, and a later pass sends once', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, null)
    expect(await resume(x, run.id)).toEqual(none('no-price'))
    expect([price(x), newLists(x)]).toEqual([null, []])

    x.provider.price = HALVED
    await x.ib('11:30', 'retry')
    await x.ib('12:00', 'retry')
    expect([price(x), newLists(x).length]).toEqual([HALVED, 1])
  })

  it('a run with no shares that enters the split: the day sent on the old price is cancelled and sent again', async () => {
    const x = allWorld()
    const id = await x.w.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 1_000_000), ticker: 'TQQQ', name: 'flat', costPpm: 0, startDate: PREV })
    const run = (await pauseRunOf(x.w.repos, id))!
    x.stored()
    x.provider.price = CLOSE
    await x.ib('04:31')
    expect([price(x), lists(x).length]).toEqual([CLOSE, 1])

    x.setClock('10:45')
    x.provider.price = HALVED
    const before = x.sent.length
    expect((await x.req('POST', `/ib/runs/${run.id}/splits`, { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect(x.sent.slice(before).map((s) => [s.text.includes('Cancel at your broker'), s.text.includes(NEW_LIST)])).toEqual([[true, false], [false, true]])
    expect(price(x)).toBe(HALVED)
  })
})

/** Makes every send take a while, and presses Resume as soon as a message with the Resume button has arrived; answers the Resume's reply. */
function resumeOnPause(x: AllWorld, id: number) {
  const send = x.deps.send
  let pressed: Promise<unknown> | null = null
  x.deps.send = async (chat, text, extra) => {
    await send(chat, text, extra)
    if (pressed === null && x.sent.at(-1)!.buttons.some((b) => b.startsWith('sp:r:'))) pressed = resume(x, id)
    await Bun.sleep(30)
  }
  return () => pressed
}

describe('a Resume pressed while the messages of the record are still going out', () => {
  it('after an amended ratio: the list is on the price in the new terms', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, HALVED)
    await resume(x, run.id)
    expect(price(x)).toBe(HALVED)
    x.setClock('11:15')
    const reply = resumeOnPause(x, run.id)
    const third = newClose(ratio(3, 1))
    await record(x, ratio(3, 1), third)
    expect(await reply()).toEqual(SENT)
    expect([price(x), newLists(x).length]).toEqual([third, 2])
    expect(newLists(x).at(-1)!.text).toContain('Reference price: $40.03')
  })

  it('after a first record: his Resume sends the list, and does not say that none goes out', async () => {
    const { x, run } = await sentOnOld()
    const reply = resumeOnPause(x, run.id)
    await record(x, SPLIT, HALVED)
    expect(await reply()).toEqual(SENT)
    expect([price(x), newLists(x).length]).toEqual([HALVED, 1])
  })
})

describe('the record and the rows it leaves', () => {
  it('a drop that fails at an amended ratio stops nothing: the run is paused, and what waits is sent', async () => {
    const x = allWorld()
    const run = await x.run('ib')
    const waiting = await x.run('ib', 'TQQQ', 'w-TQQQ')
    x.stored()
    x.provider.price = null
    x.setClock('10:45')
    await record(x, SPLIT, null)
    await resume(x, run.id)
    await x.req('POST', `/ib/runs/${waiting.id}/corrections`, { kind: 'none', effectiveOn: TODAY })
    await x.ib('11:00', 'retry')
    expect(lists(x)).toEqual([])
    x.w.repos.ibRefPriceRepo.remove = async () => { throw new Error('database down') }
    x.setClock('11:15')
    await record(x, ratio(3, 1), newClose(ratio(3, 1)))
    expect([await x.status(run.id), lists(x).length]).toEqual(['paused', 1])
  })

  it('a drop that fails stops nothing: the other runs are paused, and this one is blocked on the price that stayed', async () => {
    const { x, run } = await sentOnOld()
    const mr = await x.run('mr')
    x.w.repos.ibRefPriceRepo.remove = async () => { throw new Error('database down') }
    expect((await x.req('POST', `/ib/runs/${run.id}/splits`, { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect([await x.status(mr.id), price(x), (await detail(x, run.id)).plan.blocked]).toEqual(['paused', CLOSE, 'price-old-terms'])
    expect(x.sent.filter((s) => s.text.includes('Cancel at your broker'))).toHaveLength(1)
  })

  it.each([['new', HALVED, HALVED], ['old', CLOSE, null]] as const)(
    'an owner\'s row merged into the provider\'s is judged on one split, not two: a %s price', async (_terms, stored, left) => {
      const x = allWorld()
      await x.run('mr')
      x.stored()
      x.w.recorded(PREV, 2, 1, 'owner')
      x.w.price(TODAY, stored)
      x.setClock('10:45')
      await record(x, SPLIT, null)
      expect(x.w.f.priceSplits.map((s) => [s.effectiveOn, s.source])).toEqual([[TODAY, 'provider']])
      expect(price(x)).toBe(left)
    })

  it('removing the owner\'s split drops nothing', async () => {
    const x = allWorld()
    const run = await x.run('ib')
    x.stored()
    x.w.recorded(TODAY, 2, 1, 'owner')
    x.w.price(TODAY, CLOSE)
    x.setClock('10:45')
    expect((await x.req('DELETE', `/ib/runs/${run.id}/splits/${TODAY}`)).status).toBeLessThan(300)
    expect(price(x)).toBe(CLOSE)
  })
})
