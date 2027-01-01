import { describe, expect, test } from 'bun:test'
import type { IbSplitTrigger } from '../src/domain/ib/repo-types'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { SPLIT_PAUSE_FROM as KEY, ensureSplitPause } from '../src/wire/split-pause-from'
import { PREV, PREV2, TODAY, splitWorld, type SplitWorld } from './split-open-fixture'

const NOW = new Date('2027-02-10T15:45:00Z')
const AT = NOW.getTime() / 1000

/** A world as before the first start: the setting is absent. */
function before() {
  const w = splitWorld()
  delete w.f.settings[SPLIT_PAUSE_FROM]
  return w
}
const start = (w: SplitWorld, today = TODAY) => ensureSplitPause(w.repos, today, NOW)
const events = (w: SplitWorld, runId: number) => w.repos.splitEventRepo.listForRun(runId)

/** An IB run paused for a suspected split, as it is before the first start: no cause, and the hold of `fromDate`. */
async function heldIb(w: SplitWorld, trigger: IbSplitTrigger, fromDate = TODAY, ticker = 'TQQQ') {
  const run = await w.run('ib', 0, ticker)
  await w.repos.ibRunRepo.updateStatus(run.id, 'paused', 'split-suspected')
  const prices = trigger === 'missing' ? { priceBefore: null, priceAfter: null } : { priceBefore: 1_201_000n, priceAfter: 604_000n }
  await w.repos.ibHoldRepo.insert({ runId: run.id, fromDate, toDate: null, reason: 'split-suspected', splitTrigger: trigger, ...prices })
  return run
}
const cause = async (w: SplitWorld, id: number) => ((await w.repos.runRepo.get(id)) ?? (await w.repos.ibRunRepo.get(id)))!.pauseCause

describe('the first start', () => {
  test('a held IB run gets its event, told, with the two prices, and the cause split', async () => {
    const w = before()
    const run = await heldIb(w, 'premarket')
    await start(w)
    expect(await events(w, run.id)).toEqual([{
      runId: run.id, effectiveOn: TODAY, found: 'jump', numerator: null, denominator: null,
      seen: { before: 1_201_000n, beforeOn: PREV, after: 604_000n, afterOn: TODAY, afterAt: null, ratioNum: 2, ratioDen: 1 },
      was: 'active', openedAt: AT, toldAt: AT, askedAt: null, voidedIds: [], ordersWait: false, hadFills: false, closedAt: null, closedBy: null,
    }])
    expect(await cause(w, run.id)).toBe('split')
  })

  test('"closes" is a jump dated the trading day before the hold, "premarket" one of its own day, "missing" is missing', async () => {
    const w = before()
    const closes = await heldIb(w, 'closes', TODAY, 'AAA')
    const premarket = await heldIb(w, 'premarket', TODAY, 'BBB')
    const missing = await heldIb(w, 'missing', TODAY, 'CCC')
    await start(w)
    const of = async (id: number) => (await events(w, id)).map((e) => [e.effectiveOn, e.found, e.seen?.beforeOn ?? null, e.seen?.afterOn ?? null])
    expect(await of(closes.id)).toEqual([[PREV, 'jump', PREV2, PREV]])
    expect(await of(premarket.id)).toEqual([[TODAY, 'jump', PREV, TODAY]])
    expect(await of(missing.id)).toEqual([[PREV, 'missing', null, null]])
  })

  test('a paused IB run he paused himself and one that is active get no event', async () => {
    const w = before()
    const owner = await w.run('ib', 0, 'AAA')
    await w.repos.ibRunRepo.updateStatus(owner.id, 'paused', null)
    await w.repos.ibHoldRepo.insert({ runId: owner.id, fromDate: PREV, toDate: null, reason: 'owner' })
    const active = await w.run('ib', 0, 'BBB')
    await start(w)
    expect([await events(w, owner.id), await events(w, active.id)]).toEqual([[], []])
    expect(await cause(w, owner.id)).toBeNull()
  })

  test('an owner\'s split is closed for the IB run that counts it and for the MR run that answered it, and not for the MR run that did not', async () => {
    const w = before()
    const ib = await w.run('ib')
    const answered = await w.run('mr', 30)
    const silent = await w.run('vr', 30)
    const denied = await w.run('mr', 30, ' tqqq')
    w.recorded(PREV, 2, 1, 'owner')
    w.answer(answered.id, { effectiveOn: PREV })
    w.answer(denied.id, { effectiveOn: PREV, kind: 'none', sharesAfter: null })
    await start(w)
    const closed = { runId: ib.id, effectiveOn: PREV, found: 'recorded', numerator: 2, denominator: 1, was: 'active', closedAt: AT, closedBy: 'answered', toldAt: AT }
    expect(await events(w, ib.id)).toMatchObject([closed])
    expect(await events(w, answered.id)).toMatchObject([{ ...closed, runId: answered.id }])
    expect([await events(w, silent.id), await events(w, denied.id)]).toEqual([[], []])
    expect(await cause(w, ib.id)).toBeNull()
  })

  test('a provider\'s split gets no closed event, and an IB cycle begun after an owner\'s split counts it not', async () => {
    const w = before()
    const ib = await w.run('ib')
    w.recorded(PREV)
    w.recorded('2026-12-15', 2, 1, 'owner')
    await start(w)
    expect(await events(w, ib.id)).toEqual([])
  })

  test('was is "paused" only for a run he paused himself', async () => {
    const w = before()
    const held = await heldIb(w, 'premarket')
    const his = await w.run('mr', 30)
    await w.repos.runRepo.updateStatus(his.id, 'paused')
    w.recorded('2027-01-20', 2, 1, 'owner')
    w.answer(his.id, { effectiveOn: '2027-01-20' })
    await start(w)
    const was = async (id: number) => (await events(w, id)).map((e) => [e.effectiveOn, e.was])
    expect(await was(held.id)).toEqual([['2027-01-20', 'active'], [TODAY, 'active']])
    expect(await was(his.id)).toEqual([['2027-01-20', 'paused']])
  })

  test('the setting is stored last, and a second start writes nothing', async () => {
    const w = before()
    const run = await heldIb(w, 'premarket')
    const order: string[] = []
    const put = w.repos.splitEventRepo.put
    const set = w.repos.settingsRepo.set
    w.repos.splitEventRepo.put = async (...a) => { order.push('put'); return put(...a) }
    w.repos.settingsRepo.set = async (k, v) => { order.push(k); await set(k, v) }
    await start(w)
    expect(order).toEqual(['put', SPLIT_PAUSE_FROM])
    expect([KEY, w.f.settings[SPLIT_PAUSE_FROM]]).toEqual([SPLIT_PAUSE_FROM, TODAY])
    const row = await events(w, run.id)
    w.recorded(PREV, 2, 1, 'owner')
    await start(w, '2027-02-11')
    expect(order).toEqual(['put', SPLIT_PAUSE_FROM])
    expect(await events(w, run.id)).toEqual(row)
    expect(w.f.settings[SPLIT_PAUSE_FROM]).toBe(TODAY)
  })

  test('a start that fails between its steps 1 and 2 and runs again finishes', async () => {
    const w = before()
    const ib = await heldIb(w, 'premarket')
    const mr = await w.run('mr', 30)
    w.recorded('2027-01-20', 2, 1, 'owner')
    w.answer(mr.id, { effectiveOn: '2027-01-20' })
    w.f.splitEvents.failOpen(mr.id)
    await expect(start(w)).rejects.toThrow('refused')
    expect(w.f.settings[SPLIT_PAUSE_FROM]).toBeUndefined()
    const first = (await events(w, ib.id)).find((e) => e.closedAt === null)!
    expect([first.found, await cause(w, ib.id)]).toEqual(['jump', 'split'])
    expect(await events(w, mr.id)).toEqual([])
    await ensureSplitPause(w.repos, TODAY, new Date(NOW.getTime() + 60_000))
    expect((await events(w, ib.id)).find((e) => e.closedAt === null)).toEqual(first)
    expect((await events(w, mr.id)).map((e) => [e.effectiveOn, e.closedBy])).toEqual([['2027-01-20', 'answered']])
    expect(w.f.settings[SPLIT_PAUSE_FROM]).toBe(TODAY)
  })

  test('a failure inside step 1, with two held runs, the same', async () => {
    const w = before()
    const first = await heldIb(w, 'premarket', TODAY, 'AAA')
    const second = await heldIb(w, 'closes', TODAY, 'BBB')
    w.f.splitEvents.failOpen(second.id)
    await expect(start(w)).rejects.toThrow('refused')
    expect(w.f.settings[SPLIT_PAUSE_FROM]).toBeUndefined()
    const row = await events(w, first.id)
    expect([row.length, (await events(w, second.id)).length, await cause(w, second.id)]).toEqual([1, 0, null])
    await ensureSplitPause(w.repos, TODAY, new Date(NOW.getTime() + 60_000))
    expect(await events(w, first.id)).toEqual(row)
    expect([(await events(w, second.id)).length, await cause(w, second.id)]).toEqual([1, 'split'])
    expect(w.f.settings[SPLIT_PAUSE_FROM]).toBe(TODAY)
  })
})
