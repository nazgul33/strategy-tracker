// A run blocked by a price from before a split it counts: the price is asked for again at each later pass, and a list that comes says why.
import { describe, expect, it } from 'bun:test'
import { quietConsole } from './split-events-fixture'
import { detail, lists, newLists, none, price, record, resume, sentOnOld } from './split-old-price-fixture'
import { CLOSE, HALVED, PREV, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

quietConsole()

const LATE = 'No new orders went out earlier today: the price of today then ($120.10) did not fit the split this run counts. The price is now $60.40, which fits.'
const MISFIT = 'does not fit the split this run counts'
const late = (x: AllWorld) => x.sent.filter((s) => s.text.startsWith(LATE))
const told = (x: AllWorld) => x.sent.filter((s) => s.text.includes(MISFIT) && s.text.includes('No orders yet today'))
const pass = (x: AllWorld, hm: string) => x.ib(hm, 'retry')
const pause = (x: AllWorld, id: number) => x.req('PATCH', `/ib/runs/${id}`, { status: 'paused' })

/** A run resumed with the price source still old, and told by the next pass. */
async function toldBlocked() {
  const s = await sentOnOld()
  await record(s.x, SPLIT, CLOSE)
  expect(await resume(s.x, s.run.id)).toEqual(none('blocked'))
  await pass(s.x, '11:30')
  expect(told(s.x)).toHaveLength(1)
  return s
}

describe('a price from before a split, asked for again', () => {
  it('the source right at the next pass: one list, which says why it comes late, on the fresh price', async () => {
    const { x, run } = await toldBlocked()
    x.provider.price = HALVED
    await pass(x, '12:00')
    await pass(x, '12:30')
    expect([price(x), newLists(x).length, late(x).length]).toEqual([HALVED, 1, 1])
    // the "cancel first" head of a voided day stays, after it
    expect(late(x)[0]!.text).toContain('\nNew orders for today')
    expect(late(x)[0]!.text).toContain('the app placed nothing')
    const now = await detail(x, run.id)
    expect([now.plan.blocked, now.lateList]).toEqual([null, { before: String(CLOSE), after: String(HALVED) }])
  })

  it('answered blocked after a Resume, and no pass in between: the list says why too', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, CLOSE)
    expect(await resume(x, run.id)).toEqual(none('blocked'))
    x.provider.price = HALVED
    await pass(x, '11:30')
    expect([newLists(x).length, late(x).length]).toEqual([1, 1])
  })

  it('told by the passes alone, as after his own entry while the source lags: the stored notice says he was told', async () => {
    const { x, run } = await sentOnOld()
    expect((await x.req('POST', `/ib/runs/${run.id}/splits`, { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    await pass(x, '11:30')
    expect(told(x)).toHaveLength(1)
    x.provider.price = HALVED
    await pass(x, '12:00')
    expect([newLists(x).length, late(x).length]).toEqual([1, 1])
  })

  it('a list that no message held back has no such head', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, CLOSE)
    x.provider.price = HALVED
    expect((await resume(x, run.id)).today.kind).toBe('sent')
    expect([newLists(x).length, late(x).length]).toEqual([1, 0])
    expect((await detail(x, run.id)).lateList).toBeUndefined()
  })

  it('the source still old: asked again at each pass, no list, no second message', async () => {
    const { x } = await toldBlocked()
    const fetch = x.deps.fetchPriceOfToday!
    let asked = 0
    x.deps.fetchPriceOfToday = async (...a) => { asked++; return fetch(...a) }
    await pass(x, '12:00')
    await pass(x, '12:30')
    expect([asked, price(x), newLists(x).length, told(x).length, lists(x).length]).toEqual([2, CLOSE, 0, 1, 1])
  })

  it('the source down: the day waits for a price, and a later pass sends the list with the head', async () => {
    const { x, run } = await toldBlocked()
    x.provider.price = null
    await pass(x, '12:00')
    expect([price(x), (await detail(x, run.id)).plan.blocked, newLists(x).length]).toEqual([null, 'no-price', 0])
    expect(x.sent.at(-1)!.text).toContain('waits for a price')
    x.provider.price = HALVED
    await pass(x, '12:30')
    expect([newLists(x).length, late(x).length]).toEqual([1, 1])
  })

  it('a paused run is sent nothing, and after his Resume the list has the head', async () => {
    const { x, run } = await toldBlocked()
    expect((await pause(x, run.id)).status).toBe(200)
    x.provider.price = HALVED
    await pass(x, '12:00')
    expect([newLists(x).length, price(x)]).toEqual([0, CLOSE])
    expect((await resume(x, run.id, '12:10')).today.kind).toBe('sent')
    expect([newLists(x).length, late(x).length]).toEqual([1, 1])
  })

  it('after the last pass nothing goes out, and a Resume with no price says so', async () => {
    const { x, run } = await toldBlocked()
    await pause(x, run.id)
    await x.ib('15:00', 'final')
    x.provider.price = null
    expect(await resume(x, run.id, '15:10')).toEqual(none('no-more-passes'))
    expect(newLists(x)).toHaveLength(0)
  })

  it('MR and VR on the ticker see no jump and are not paused again', async () => {
    const x = allWorld()
    const ib = await x.run('ib')
    const others = [await x.run('mr'), await x.run('vr')]
    x.stored()
    x.provider.price = CLOSE
    await x.ib('04:31')
    x.setClock('10:45')
    await record(x, SPLIT, CLOSE)
    await resume(x, ib.id)
    await pass(x, '11:30')
    const before = await Promise.all(others.map((r) => x.events(r.id)))
    const count = x.sent.length
    x.provider.price = HALVED
    await pass(x, '12:00')
    expect(await Promise.all(others.map((r) => x.events(r.id)))).toEqual(before)
    expect(x.sent.slice(count).map((s) => s.text.startsWith(LATE))).toEqual([true])
  })
})

describe('beside a run that answered "No split" and has its day', () => {
  /** Two IB runs sent on the old price; one counts the split and is blocked, the other denies it and gets its list on that price. */
  async function two() {
    const { x, run } = await sentOnOld()
    const denier = await x.run('ib', 'TQQQ', 'denier')
    await pass(x, '10:46')
    await record(x, SPLIT, CLOSE)
    expect(await resume(x, run.id)).toEqual(none('blocked'))
    x.setClock('11:10')
    expect((await x.req('POST', `/ib/runs/${denier.id}/corrections`, { kind: 'none', effectiveOn: TODAY })).status).toBe(201)
    await pass(x, '11:30')
    return { x, run, denier }
  }
  const parts = (x: AllWorld, id: number) => x.w.f.ib.logs.filter((l) => l.runId === id && l.tradeDate === TODAY && l.kind !== 'changed').map((l) => l.kind)
  const cancels = (x: AllWorld) => x.sent.filter((s) => s.text.includes('Cancel at your broker')).length
  const noMatch = (x: AllWorld) => x.sent.filter((s) => s.text.startsWith('denier') && s.text.includes('no longer match the books')).length

  it.each([['the source down', null], ['a fresh price', HALVED]])('%s: the denier\'s day stands, and nothing says it changed', async (_name, then) => {
    const { x, denier } = await two()
    const [rows, cancelled] = [parts(x, denier.id), cancels(x)]
    x.provider.price = then
    await pass(x, '12:00')
    await pass(x, '12:30')
    const page = await detail(x, denier.id)
    expect([parts(x, denier.id), cancels(x), noMatch(x), page.sent, page.plan.blocked]).toEqual([rows, cancelled, 0, 'same', null])
    expect(late(x)).toHaveLength(then === null ? 0 : 1)
  })

  it('a fill booked for the denier after the price was asked again is still told', async () => {
    const { x, denier } = await two()
    x.provider.price = HALVED
    await pass(x, '12:00')
    expect(noMatch(x)).toBe(0)
    x.setClock('12:10')
    const res = await x.req('POST', `/ib/runs/${denier.id}/fills`, { side: 'buy', shares: 10, price: '100.00', fee: '0.00', filledOn: PREV })
    expect(res.status).toBe(201)
    expect([noMatch(x), (await detail(x, denier.id)).sent]).toEqual([1, 'differs'])
  })
})

/** 30.00: a jump from the 60.05 of a 2 for 1, and not a price from before it. */
const JUMP_PRICE = 300_000n

/** The record of the 2 for 1 while the source gives `JUMP_PRICE`: the run is blocked, and told by the 11:30 pass. */
async function toldJump() {
  const s = await sentOnOld()
  await record(s.x, SPLIT, JUMP_PRICE)
  expect(await resume(s.x, s.run.id)).toEqual(none('blocked'))
  await pass(s.x, '11:30')
  expect([price(s.x), told(s.x).length]).toEqual([JUMP_PRICE, 1])
  return s
}

const asks = (x: AllWorld) => {
  const fetch = x.deps.fetchPriceOfToday!
  const count = { n: 0 }
  x.deps.fetchPriceOfToday = async (...a) => { count.n++; return fetch(...a) }
  return count
}

describe('a price that blocks as a jump from the last close, asked for again', () => {
  it('the source right at the next pass: one list with the head', async () => {
    const { x, run } = await toldJump()
    x.provider.price = HALVED
    await pass(x, '12:00')
    const head = 'No new orders went out earlier today: the price of today then ($30.00) did not fit'
    expect([price(x), newLists(x).length, x.sent.filter((s) => s.text.startsWith(head)).length, (await detail(x, run.id)).plan.blocked]).toEqual([HALVED, 1, 1, null])
  })

  it('the same price again: asked at each pass, no list, no second message', async () => {
    const { x } = await toldJump()
    const asked = asks(x)
    await pass(x, '12:00')
    await pass(x, '12:30')
    expect([asked.n, price(x), newLists(x).length, told(x).length]).toEqual([2, JUMP_PRICE, 0, 1])
  })

  // The stored price is also what MR and VR read as the jump's evidence.
  it.each([['the same', JUMP_PRICE], ['none', null], ['a fitting one', HALVED]])(
    'MR and VR that answered the split are not paused again when the price asked again is %s', async (_name, then) => {
      const x = allWorld()
      const ib = await x.run('ib')
      const others = [await x.run('mr'), await x.run('vr')]
      x.stored()
      x.provider.price = CLOSE
      await x.ib('04:31')
      x.setClock('10:45')
      await record(x, SPLIT, JUMP_PRICE)
      for (const r of others) {
        const res = await x.req('POST', `/runs/${r.id}/split-answers`, { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 })
        expect(res.status).toBe(201)
      }
      await resume(x, ib.id)
      await pass(x, '11:30')
      const seen = async () => Promise.all(others.map(async (r) => [await x.status(r.id), await x.events(r.id)]))
      const before = structuredClone(await seen())
      const asked = asks(x)
      x.provider.price = then
      await pass(x, '12:00')
      await pass(x, '12:30')
      expect(asked.n).toBeGreaterThan(0)
      expect(await seen()).toEqual(before)
      expect(before.map(([status]) => status)).toEqual(['active', 'active'])
    })

  it.each([['the same', JUMP_PRICE], ['none', null], ['a fitting one', HALVED]])(
    'a run that answered "No split" keeps its day when the price asked again is %s', async (_name, then) => {
      const { x, run } = await sentOnOld()
      const denier = await x.run('ib', 'TQQQ', 'denier')
      await pass(x, '10:46')
      await record(x, SPLIT, CLOSE)
      expect(await resume(x, run.id)).toEqual(none('blocked'))
      x.setClock('11:10')
      expect((await x.req('POST', `/ib/runs/${denier.id}/corrections`, { kind: 'none', effectiveOn: TODAY })).status).toBe(201)
      const mine = () => x.w.f.ib.logs.filter((l) => l.runId === denier.id && l.tradeDate === TODAY && l.kind !== 'changed').map((l) => l.kind)
      const rows = mine()
      const cancels = () => x.sent.filter((s) => s.text.includes('Cancel at your broker')).length
      const cancelled = cancels()
      x.provider.price = JUMP_PRICE
      await pass(x, '11:30')
      expect(price(x)).toBe(JUMP_PRICE)
      x.provider.price = then
      await pass(x, '12:00')
      expect([mine(), cancels()]).toEqual([rows, cancelled])
    })
})

/** The head whatever price it names. */
const anyLate = (x: AllWorld) => x.sent.filter((s) => s.text.startsWith('No new orders went out earlier today'))
/** A process restart: nothing the modules kept by the repositories' object is left; the stored rows are. */
const restart = (x: AllWorld) => { x.deps.repos = { ...x.w.repos } }

describe('why a list comes late, read from what is stored', () => {
  it('after a restart between the block and the list, the head is there with the price he was told', async () => {
    const { x, run } = await toldBlocked()
    x.provider.price = null
    await pass(x, '12:00')
    restart(x)
    x.provider.price = HALVED
    await pass(x, '12:30')
    expect([newLists(x).length, late(x).length]).toEqual([1, 1])
    expect((await detail(x, run.id)).lateList).toEqual({ before: String(CLOSE), after: String(HALVED) })
  })

  it('an answer that says blocked, as "Split as assumed" does, and no pass in between: the list says why', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, CLOSE)
    x.setClock('11:00')
    const res = await x.req('POST', `/ib/runs/${run.id}/corrections`, { kind: 'split', effectiveOn: TODAY })
    expect(res.body.today).toEqual({ kind: 'none', why: 'blocked' })
    x.provider.price = HALVED
    await pass(x, '11:30')
    expect([newLists(x).length, late(x).length]).toEqual([1, 1])
  })

  it('names the price he was told, not one asked for since', async () => {
    const { x } = await toldBlocked()
    x.provider.price = 1_198_000n
    await pass(x, '12:00')
    x.provider.price = HALVED
    await pass(x, '12:30')
    expect([anyLate(x).length, late(x).length]).toEqual([1, 1])
  })

  it('the notice names a newer price than the answer saw: the list names the one in the notice', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, CLOSE)
    x.setClock('11:00')
    await x.req('POST', `/ib/runs/${run.id}/corrections`, { kind: 'split', effectiveOn: TODAY })
    x.provider.price = 1_198_000n
    await pass(x, '11:30')
    expect(told(x)[0]!.text).toContain('119.80')
    x.provider.price = HALVED
    await pass(x, '12:00')
    expect(x.sent.filter((s) => s.text.includes('then ($119.80)'))).toHaveLength(1)
  })

  it('he takes his entry back and removes the split: the list says nothing of a split the run no longer counts', async () => {
    const { x, run } = await sentOnOld()
    const entered = await x.req('POST', `/ib/runs/${run.id}/splits`, { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 })
    await pass(x, '11:30')
    expect(told(x)).toHaveLength(1)
    x.provider.price = 1_199_000n
    await pass(x, '12:00')
    x.setClock('12:10')
    expect((await x.req('DELETE', `/ib/runs/${run.id}/corrections/${entered.body.id}`)).status).toBe(204)
    expect((await x.req('DELETE', `/ib/runs/${run.id}/splits/${TODAY}`)).status).toBe(204)
    if ((await x.status(run.id)) === 'paused') await resume(x, run.id, '12:20')
    expect([newLists(x).length, anyLate(x).length]).toEqual([1, 0])
    expect((await detail(x, run.id)).lateList).toBeUndefined()
  })

  it('a further list of the day, the late one voided, has the "cancel first" head alone', async () => {
    const { x, run } = await toldBlocked()
    x.provider.price = HALVED
    await pass(x, '12:00')
    expect([newLists(x).length, anyLate(x).length]).toEqual([1, 1])
    // the provider amends the ratio: the late list is voided, and a further one goes out on the price in the new terms
    x.setClock('12:10')
    await record(x, { ...SPLIT, numerator: 3 }, 402_000n)
    await resume(x, run.id, '12:15')
    await pass(x, '12:30')
    expect([newLists(x).length, anyLate(x).length]).toEqual([2, 1])
    expect((await detail(x, run.id)).lateList).toBeUndefined()
  })

  it('a first list of the day, with none to cancel, has the head too', async () => {
    const x = allWorld()
    const run = await x.run('ib')
    x.stored()
    x.setClock('04:00')
    await record(x, SPLIT, CLOSE)
    expect((await resume(x, run.id, '04:10')).today.kind).toBe('none')
    await x.ib('04:31')
    expect(told(x)).toHaveLength(1)
    x.provider.price = HALVED
    await x.ib('05:00')
    expect([late(x).length, late(x)[0]!.text.includes('Cancel at your broker')]).toEqual([1, false])
    expect(late(x)[0]!.text).toContain('Infinite Buying orders for')
  })

  it('an ordinary first list has no head', async () => {
    const { x, run } = await sentOnOld()
    expect([anyLate(x).length, (await detail(x, run.id)).lateList]).toEqual([0, undefined])
  })

  it('yesterday\'s mark does not head today\'s list', async () => {
    const { x, run } = await sentOnOld()
    await x.w.repos.ibDayNoticeRepo.put(run.id, PREV, 'old-price', 999_000n)
    await record(x, SPLIT, CLOSE)
    x.provider.price = HALVED
    expect((await resume(x, run.id)).today.kind).toBe('sent')
    expect([newLists(x).length, anyLate(x).length]).toEqual([1, 0])
  })

  it('a second run on the ticker is not headed by the first run\'s mark', async () => {
    const { x, run } = await sentOnOld()
    const other = await x.run('ib', 'TQQQ', 'other')
    await pass(x, '10:46')
    await record(x, SPLIT, CLOSE)
    await resume(x, run.id)
    await pass(x, '11:30')
    x.provider.price = HALVED
    await pass(x, '12:00')
    expect((await resume(x, other.id, '12:10')).today.kind).toBe('sent')
    expect(anyLate(x)).toHaveLength(1)
    expect((await detail(x, other.id)).lateList).toBeUndefined()
  })
})

describe('what he is told about asking again', () => {
  const PROMISE = 'The app asks for the price again at each pass until 15:00 New York'
  const NO_MORE = 'No later pass asks for the price today'

  it('before the last pass: names its time, in the message and on the page', async () => {
    const { x, run } = await toldBlocked()
    expect([told(x)[0]!.text.includes(PROMISE), told(x)[0]!.text.includes(NO_MORE)]).toEqual([true, false])
    expect((await detail(x, run.id)).askAgainUntil).toBe('15:00')
    x.setClock('15:00')
    expect((await detail(x, run.id)).askAgainUntil).toBeUndefined()
  })

  it('first told at the last pass: no further pass is promised', async () => {
    const { x, run } = await sentOnOld()
    await record(x, SPLIT, CLOSE)
    await resume(x, run.id)
    await pass(x, '15:00')
    expect([told(x).length, told(x)[0]!.text.includes('at each pass'), told(x)[0]!.text.includes(NO_MORE)]).toEqual([1, false, true])
  })

  it('a run with nothing blocking has no such time', async () => {
    const { x, run } = await sentOnOld()
    expect((await detail(x, run.id)).askAgainUntil).toBeUndefined()
  })
})
