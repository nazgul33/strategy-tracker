import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { nyNowOf } from '../src/domain/ib/order-day'
import { sendIbToday } from '../src/wire/ib-send-today'
import { countSplit } from '../src/wire/run-resume'
import { openRunEvent } from '../src/wire/split-events'
import { IB_PREV, IB_TODAY, seedCloses, silence } from './ib-day-fixture'
import { HALVED, slotsFrom } from './ib-split-pass-fixture'
import { NEW_LIST, NOT_SENT, secondSetup, type SecondSetup } from './ib-second-list-fixture'
import { noHooks } from './no-hooks'

const SENT = { kind: 'resumed', today: { kind: 'sent', same: false } } as const
const SAME = { kind: 'sent', same: true } as const
const LATER = ['12:00', '13:00', '14:00', '15:00']

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

const passes = async (s: SecondSetup, slots: readonly string[] = LATER) => { for (const hhmm of slots) await s.slot(hhmm) }
const mornings = (s: SecondSetup) => s.kinds().filter((k) => k === 'morning').length

/** The run got one more list and the passes after it add nothing. */
async function oneNewList(s: SecondSetup) {
  expect(s.newLists()).toHaveLength(1)
  expect(await s.mark()).toBeNull()
  expect(await s.full()).toHaveLength(2)
  expect(await s.voidedParts()).toHaveLength(2)
  const n = s.sent.length
  await passes(s)
  expect(s.sent).toHaveLength(n)
}

describe('N8: sent, voided, resumed', () => {
  test('one new list, and the passes after it add none', async () => {
    const s = await secondSetup()
    await s.voided()
    expect(await s.resume()).toEqual(SENT)
    const list = s.sent.at(-1)!
    expect(list).toStartWith(`${NEW_LIST}, TQQQ, run ${s.runId}. They replace the list of 04:31.\n`)
    expect(list).toMatch(/^Cancel first, if they are still at the broker: .*SELL limit \d+ @ 11\.50/m)
    expect(list).toContain('If one of those has filled, do not place the new list. Book the fill, and place by hand what you still want today.')
    expect(list).not.toContain(t('today-same', 'en'))
    expect((await s.full()).map((p) => p.fixedAt)).toEqual([s.atEpoch('11:00'), s.atEpoch('11:00')])
    expect(mornings(s)).toBe(2)
    await oneNewList(s)
    // The split's holds are over and the day's hold is lifted.
    expect((await s.holds()).filter(([reason]) => reason === 'no-data')).toEqual([])
  })

  test('not resumed: no new list', async () => {
    const s = await secondSetup()
    await s.voided()
    await passes(s, slotsFrom('11:00'))
    expect([s.newLists(), await s.voidedParts(), (await s.mark())?.by.cause]).toEqual([[], [], 'split'])
  })

  test.each([['16:05', IB_TODAY], ['13:05', '2027-11-26']])('resumed at %s on %s: nothing, after-close', async (hhmm, day) => {
    const s = await secondSetup()
    await s.voided()
    s.deps.today = () => day
    s.at(hhmm, day)
    expect(await s.resume()).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'after-close' } })
    expect(s.newLists()).toEqual([])
  })

  test('a Resume at 15:59 whose price request ends at 16:01: nothing is fixed or sent, after-close', async () => {
    const s = await secondSetup()
    await s.voided()
    s.f.ib.refs.length = 0
    s.price.value = HALVED
    const fetch = s.deps.fetchPriceOfToday!
    s.deps.fetchPriceOfToday = async (ticker, day) => { const price = await fetch(ticker, day); s.at('16:01'); return price }
    s.at('15:59')
    expect(await s.resume()).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'after-close' } })
    expect([s.newLists(), await s.voidedParts(), (await s.mark())?.by.cause]).toEqual([[], [], 'split'])
  })

  test('no price at the Resume: no-price, and the next pass sends it once', async () => {
    const s = await secondSetup()
    await s.voided()
    s.f.ib.refs.length = 0
    s.price.value = null
    expect(await s.resume()).toEqual({ kind: 'resumed', today: { kind: 'none', why: 'no-price' } })
    expect(s.newLists()).toEqual([])
    s.price.value = HALVED
    await s.slot('11:30')
    await oneNewList(s)
  })

  test('no price up to the last pass: first that the new list waits for a price, last that it was not sent', async () => {
    const s = await secondSetup()
    await s.voided()
    s.f.ib.refs.length = 0
    s.price.value = null
    await s.resume()
    const n = s.sent.length
    await passes(s, slotsFrom('11:30'))
    expect(s.sent.slice(n)).toEqual([expect.stringContaining('The new list for today (2026-12-08) waits for a price'), `Tq  TQQQ — ${NOT_SENT}`])
    expect(s.sent.filter((text) => text.includes('No orders yet today'))).toEqual([])
    expect(s.newLists()).toEqual([])
  })

  test('"no split": the same orders, the head says nothing changed, fixed at the time of now', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    await s.split()
    await s.slot('10:45')
    s.at('11:00')
    const old = (await s.full()).map((p) => p.ordersJson)
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })
    expect([res.status, res.body.today]).toEqual([201, SAME])
    expect(s.sent.at(-1)).toStartWith(`${t('today-same', 'en')}\nIf one of them has filled, do not place the others again.`)
    expect(s.sent.at(-1)).not.toContain(NEW_LIST)
    expect(s.sent.at(-1)).not.toContain('Cancel first')
    expect((await s.full()).map((p) => [p.ordersJson, p.fixedAt])).toEqual(old.map((o) => [o, s.atEpoch('11:00')]))
    await oneNewList(s)
  })
})

describe('rows 18 to 26: what is sent then', () => {
  test('18, a pending split: a new list once the split is recorded', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    s.deps.recordSplits = undefined
    s.f.pendingSplits.push({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1, quiet: false, firstSeenAtMs: 0, lastTriedAtMs: 0 })
    await s.slot('10:45')
    expect((await s.mark())?.by.cause).toBe('split')
    s.at('11:00')
    s.price.value = HALVED
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect([res.status, res.body.today]).toEqual([201, { kind: 'none', why: 'prices-pending' }])
    expect(s.newLists()).toEqual([])
    s.f.pendingSplits.length = 0
    await s.slot('11:30')
    await oneNewList(s)
  })

  test('19, a calendar entry due: his answer sends the new list', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY }])
    await s.slot('10:45')
    expect((await s.mark())?.by.cause).toBe('split')
    s.at('11:00')
    s.price.value = HALVED
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect([res.status, res.body.today]).toEqual([201, { kind: 'sent', same: false }])
    await oneNewList(s)
  })

  test('20, a jump: "no split" sends the new list', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    s.priced(HALVED)
    await s.slot('10:45')
    expect((await s.events()).map((e) => [e.found, e.closedAt])).toEqual([['jump', null]])
    s.at('11:00')
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })
    expect([res.status, res.body.today]).toEqual([201, { kind: 'sent', same: false }])
    await oneNewList(s)
  })

  test('21, closes missing: "no split" sends the new list', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    s.at('10:45')
    await openRunEvent(s.pauseDeps(), { ...(await s.run()), strategy: 'ib' }, {
      effectiveOn: IB_PREV, found: 'missing', numerator: null, denominator: null, recorded: false, source: 'prices', seen: null,
    })
    expect((await s.mark())?.by).toEqual({ cause: 'split', splitOn: IB_PREV })
    s.at('11:00')
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })
    expect([res.status, res.body.today]).toEqual([201, SAME])
    await oneNewList(s)
  })

  test('22, entered by him on this run: the cancel message, then the new list', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    s.at('11:00')
    s.price.value = HALVED
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect(res.status).toBe(201)
    expect((await s.run()).status).toBe('active')
    expect(s.sent).toHaveLength(3)
    expect(s.sent[1]).toContain('Cancel at your broker the orders sent today')
    expect(s.sent[2]).toStartWith(NEW_LIST)
    await oneNewList(s)
  })

  test('23 and 24, entered and removed on another IB run: a new list after each Resume, and for the acting run after each entry', async () => {
    const s = await secondSetup()
    const two = await s.sibling()
    await s.pass('04:31')
    const listsOf = (id: number) => s.f.ib.logs.filter((l) => l.runId === id && l.kind === 'morning').length
    s.at('11:00')
    s.price.value = HALVED
    const entered = await s.req('POST', `/api/ib/runs/${two}/splits`, { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect(entered.status).toBe(201)
    expect([(await s.run()).status, listsOf(s.runId), listsOf(two)]).toEqual(['paused', 1, 2])
    s.at('11:05')
    expect(await s.resume()).toEqual(SENT)
    expect([listsOf(s.runId), listsOf(two)]).toEqual([2, 2])

    // Only a split no run has answered can be removed.
    expect((await s.req('DELETE', `/api/ib/runs/${two}/corrections/${entered.body.id}`)).status).toBe(204)
    s.at('11:10')
    s.priced(100_000n)
    expect((await s.req('DELETE', `/api/ib/runs/${two}/splits/${IB_TODAY}`)).status).toBeLessThan(300)
    expect([(await s.run()).status, listsOf(s.runId), listsOf(two)]).toEqual(['paused', 2, 3])
    s.at('11:15')
    expect(await s.resume()).toEqual(SENT)
    expect([listsOf(s.runId), listsOf(two)]).toEqual([3, 3])
    expect((await s.voidedParts()).map((p) => p.voided)).toEqual([2, 2, 1, 1])
    const n = s.sent.length
    await passes(s)
    expect(s.sent).toHaveLength(n)
  })

  test('25, the ratio amended: voided again, and a new list after the Resume', async () => {
    const s = await secondSetup()
    await s.voided()
    expect(await s.resume()).toEqual(SENT)
    await s.amended(3, 33_333n)
    await s.slot('11:30')
    expect((await s.run()).status).toBe('paused')
    await passes(s, ['11:45'])
    expect(s.newLists()).toHaveLength(1)
    s.at('12:00')
    expect(await s.resume()).toEqual(SENT)
    expect(s.newLists()).toHaveLength(2)
    expect((await s.voidedParts()).map((p) => p.voided)).toEqual([2, 2, 1, 1])
  })

  test('26, recorded after his "no split": "Count the split", Resume, a new list', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    s.priced(HALVED)
    await s.slot('10:45')
    s.at('11:00')
    await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none' })
    expect(s.newLists()).toHaveLength(1)
    await s.split()
    await s.slot('11:30')
    expect([(await s.run()).status, (await s.mark())?.by.cause]).toEqual(['paused', 'split'])
    s.at('12:00')
    expect(await countSplit({ ...s.pauseDeps(), splitHooks: noHooks }, s.runId)).toMatchObject({ kind: 'counted' })
    expect(s.newLists()).toHaveLength(1)
    expect(await s.resume()).toEqual(SENT)
    expect(s.newLists()).toHaveLength(2)
  })
})

describe('a second list after a split dated before today', () => {
  test('after a jump dated the trading day before: "no split" sends one new list and the mark is gone', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    // A close that arrives late: the two stored closes now fit a 2-for-1 split.
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 200_000n]])
    await s.slot('10:45')
    expect((await s.events()).map((e) => [e.effectiveOn, e.found])).toEqual([[IB_PREV, 'jump']])
    expect((await s.mark())?.by).toEqual({ cause: 'split', splitOn: IB_PREV })
    s.at('11:00')
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none', effectiveOn: IB_PREV })
    expect([res.status, res.body.today]).toEqual([201, SAME])
    await oneNewList(s)
  })

  test('after the event moved: the record is dated the day before the mark, and the Resume sends one new list', async () => {
    const s = await secondSetup()
    await s.pass('04:31')
    s.priced(HALVED)
    await s.slot('10:45')
    // The record dates the split a day earlier, so that the close of that day is on the new terms.
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, HALVED]])
    await s.split(IB_PREV)
    await s.slot('10:50')
    expect((await s.events()).map((e) => [e.effectiveOn, e.found])).toEqual([[IB_PREV, 'recorded']])
    expect((await s.mark())?.by).toEqual({ cause: 'split', splitOn: IB_TODAY })
    s.at('11:00')
    expect(await s.resume()).toEqual(SENT)
    await oneNewList(s)
  })
})

describe('sendIbToday on a day that may be fixed again', () => {
  test('two resumes of one day: the second one finds the list out', async () => {
    const s = await secondSetup()
    await s.voided()
    expect(await s.resume()).toEqual(SENT)
    expect(await sendIbToday(s.pauseDeps(), s.runId)).toEqual({ kind: 'none', why: 'already-out' })
    expect(nyNowOf(s.deps).time).toBe('11:00')
    expect(s.newLists()).toHaveLength(1)
  })
})
