import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import { setup, TODAY } from './split-decisions-fixture'

// Today is Thursday 2026-12-10. An entry dated 12-07 (Mon) is three trading days past, one dated 12-08 two, one dated 12-09 one.
type T = ReturnType<typeof setup>
const kinds = async (t: T, tracked?: string[]) => (await t.load(tracked)).decisions.map((d) => d.kind)
const stateOf = async (t: T, id: number) => (await t.load()).entries.find((e) => e.row.id === id)?.state

describe('Calendar split not seen', () => {
  test('opens two trading days past the entry\'s day for a ticker the app held prices of before it, and not a day earlier', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-12-01')
    const e8 = t.entry({ effectiveOn: '2026-12-08' as ISODate })
    t.entry({ effectiveOn: '2026-12-09' as ISODate })
    const board = await t.load()
    expect(board.decisions).toEqual([{ kind: 'not-seen', entry: e8, told: false }])
    expect(board.entries.map((e) => [e.row.effectiveOn, e.state])).toEqual([['2026-12-08', 'decision'], ['2026-12-09', 'waiting']])
  })

  test('needs prices from before the entry\'s day: the candle row\'s New York day or the oldest stored daily price', async () => {
    const t = setup()
    t.entry()
    expect(await kinds(t)).toEqual([]) // nothing held of the ticker at all
    await t.collected('TQQQ', '2026-12-07')
    expect(await kinds(t)).toEqual([]) // the row was made on the entry's day, not before it
    t.oldestDaily.set('TQQQ', '2026-12-04' as ISODate)
    expect(await kinds(t)).toEqual(['not-seen'])
    t.oldestDaily.set('TQQQ', '2026-12-07' as ISODate)
    expect(await kinds(t)).toEqual([])
    await t.collected('TQQQ', '2026-12-06')
    expect(await kinds(t)).toEqual(['not-seen'])
  })

  test('the row\'s day is the New York day: a row made at 02:00 UTC on 12-08 was made on 12-07', async () => {
    const t = setup()
    t.entry({ effectiveOn: '2026-12-07' as ISODate })
    await t.collected('TQQQ', '2026-12-08')
    t.bars.tickerRows.get('TQQQ')!.createdAt = Date.parse('2026-12-07T02:00:00Z') // 21:00 on 12-06 in New York
    expect(await kinds(t)).toEqual(['not-seen'])
    t.bars.tickerRows.get('TQQQ')!.createdAt = Date.parse('2026-12-08T02:00:00Z') // 21:00 on 12-07
    expect(await kinds(t)).toEqual([])
  })

  test('a future entry, 7 or more days ahead, is no item for a ticker with prices from before it', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-12-01')
    for (const on of ['2026-12-11', '2026-12-17', '2026-12-31']) t.entry({ effectiveOn: on as ISODate })
    expect(await kinds(t)).toEqual([])
    expect((await t.load()).entries.map((e) => e.state)).toEqual(['upcoming', 'upcoming', 'upcoming'])
  })

  test('not while the ticker is held, not when an owner\'s row or a provider\'s row answers it, not for a ticker that is not tracked', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-12-01')
    t.entry()
    expect(await kinds(t)).toEqual(['not-seen'])
    expect(await kinds(t, ['SOXL'])).toEqual([])
    t.provider('2026-12-08', { source: 'owner' })
    expect(await kinds(t)).toEqual([])
    t.bars.priceSplits.length = 0
    t.provider('2026-12-08')
    expect(await kinds(t)).toEqual([])
    t.bars.priceSplits.length = 0
    await t.hold('TQQQ', { factorPpm: 900_000 })
    expect(await kinds(t)).toEqual(['prices-changed']) // a hold with no explanation, and no second item beside it
  })

  test('not before ask_after: a watched entry is asked again on that day', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-12-01')
    const e = t.entry()
    for (const [askAfter, open] of [['2026-12-11', false], ['2026-12-10', true], ['2026-12-09', true], [null, true]] as const) {
      e.askAfter = askAfter
      expect(await kinds(t)).toEqual(open ? ['not-seen'] : [])
    }
  })

  test('not for a dismissed or a gone entry; an entry with no ratio is asked about like any other', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-09-01')
    const e = t.entry({ numerator: null, denominator: null, ratioText: 'odd' })
    expect(await kinds(t)).toEqual(['not-seen'])
    e.dismissedAt = 1
    expect(await kinds(t)).toEqual([])
    e.dismissedAt = null
    e.missed = 2
    expect(await kinds(t)).toEqual([])
    e.missed = 1
    expect(await kinds(t)).toEqual(['not-seen'])
    t.entry({ effectiveOn: '2026-11-09' as ISODate })
    t.entry({ effectiveOn: '2026-11-10' as ISODate })
    expect((await t.load()).entries.map((x) => x.row.effectiveOn)).toEqual(['2026-11-09', '2026-11-10', '2026-12-07'])
    expect((await kinds(t))).toEqual(['not-seen', 'not-seen', 'not-seen'])
  })
})

describe('an open decision never drops off the list', () => {
  test('a not-seen item whose entry is 45 days old and was watched twice is listed once it reopens, with its entry and the state decision', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-09-01')
    const e = t.entry({ effectiveOn: '2026-10-26' as ISODate })
    for (const askAfter of ['2026-12-11', '2026-12-17']) { // watched until a day that is still ahead
      e.askAfter = askAfter as ISODate
      const board = await t.load()
      expect(board.decisions).toEqual([])
      expect(board.entries).toEqual([])
    }
    e.askAfter = '2026-12-10' as ISODate
    const board = await t.load()
    expect(board.decisions).toEqual([{ kind: 'not-seen', entry: e, told: false }])
    expect(board.entries).toEqual([{ row: e, state: 'decision' }])
  })

  test('a ratios-differ item 40 days old is listed until it is acknowledged, then leaves both lists', async () => {
    const t = setup()
    const e = t.entry({ effectiveOn: '2026-10-31' as ISODate })
    t.provider('2026-10-30', { numerator: 3, denominator: 1 })
    const board = await t.load()
    expect(board.decisions).toMatchObject([{ kind: 'ratios-differ', entry: { id: e.id } }])
    expect(board.entries).toEqual([{ row: e, state: 'decision' }])
    e.acknowledgedAt = 1
    expect(await t.load()).toEqual({ decisions: [], entries: [], explanations: {} })
  })

  test('an entry older than 30 days with no decision is not listed, dismissed or not; a recent one is', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-09-01')
    t.entry({ effectiveOn: '2026-10-31' as ISODate, dismissedAt: 1 })
    t.entry({ effectiveOn: '2026-10-20' as ISODate, askAfter: '2026-12-20' as ISODate })
    t.entry({ effectiveOn: '2026-10-15' as ISODate, missed: 2 })
    const recent = t.entry({ effectiveOn: '2026-11-10' as ISODate, dismissedAt: 1 })
    expect((await t.load()).entries.map((x) => [x.row.id, x.state])).toEqual([[recent.id, 'dismissed']])
  })

  test('the entry of an old open decision is in the entries beside the recent ones, in day order', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-09-01')
    const old = t.entry({ effectiveOn: '2026-10-01' as ISODate })
    const recent = t.entry({ effectiveOn: '2026-12-15' as ISODate })
    expect((await t.load()).entries.map((x) => [x.row.id, x.state])).toEqual([[old.id, 'decision'], [recent.id, 'upcoming']])
  })
})

describe('Ratios differ', () => {
  test('opens when a provider\'s split near the entry has a ratio more than 2% from the entry\'s, and carries the recorded ratio', async () => {
    const t = setup()
    const e = t.entry({ effectiveOn: '2026-12-08' as ISODate })
    t.provider('2026-12-09', { numerator: 3, denominator: 1 })
    expect((await t.load()).decisions).toEqual([{ kind: 'ratios-differ', entry: e, recorded: { effectiveOn: '2026-12-09', numerator: 3, denominator: 1 }, told: false }])
    expect(await stateOf(t, e.id)).toBe('decision')
  })

  test('100 for 799 against 1 for 8 is no difference; 5 for 41 against 1 for 8 is', async () => {
    const t = setup()
    const e = t.entry({ numerator: 100, denominator: 799, ratioText: '100 : 799' })
    t.provider('2026-12-07', { numerator: 1, denominator: 8 })
    expect(await kinds(t)).toEqual([])
    expect(await stateOf(t, e.id)).toBe('recorded')
    e.numerator = 5
    e.denominator = 41
    expect(await kinds(t)).toEqual(['ratios-differ'])
  })

  test('1.9% apart is no difference, 2.1% apart is (of the larger ratio)', async () => {
    const t = setup()
    const e = t.entry({ numerator: 1000, denominator: 1, ratioText: '1000 : 1' })
    t.provider('2026-12-07', { numerator: 1019, denominator: 1 })
    expect(await kinds(t)).toEqual([])
    t.bars.priceSplits[0]!.numerator = 1021
    expect(await kinds(t)).toEqual(['ratios-differ'])
    t.bars.priceSplits[0]!.numerator = 979 // 2.1% under
    expect(await kinds(t)).toEqual(['ratios-differ'])
    t.bars.priceSplits[0]!.numerator = 981
    expect(await kinds(t)).toEqual([])
    expect(await stateOf(t, e.id)).toBe('recorded')
  })

  test('is told when the entry was asked about at or after the record of the split it differs from', async () => {
    const t = setup()
    const e = t.entry()
    t.provider('2026-12-07', { numerator: 3, denominator: 1, recordedAtMs: 10_000 })
    const told = async () => ((await t.load()).decisions[0] as { told: boolean }).told
    expect(await told()).toBe(false) // never asked
    e.askedAt = 9_999
    expect(await told()).toBe(false) // asked about before the record: that was the not-seen item
    e.askedAt = 10_000
    expect(await told()).toBe(true)
    e.askedAt = 20_000
    expect(await told()).toBe(true)
    delete t.bars.priceSplits[0]!.recordedAtMs
    e.askedAt = 9_999
    expect(await told()).toBe(true) // no instant to compare: asked is asked
    e.askedAt = null
    expect(await told()).toBe(false)
  })

  test('closes on acknowledge, on a dismissed or gone entry, for an entry with no ratio and for an owner\'s row', async () => {
    const t = setup()
    const e = t.entry()
    t.provider('2026-12-07', { numerator: 3, denominator: 1 })
    expect(await kinds(t)).toEqual(['ratios-differ'])
    e.acknowledgedAt = 1
    expect(await kinds(t)).toEqual([])
    expect(await stateOf(t, e.id)).toBe('recorded')
    e.acknowledgedAt = null
    e.dismissedAt = 1
    expect(await kinds(t)).toEqual([])
    e.dismissedAt = null
    e.missed = 2
    expect(await kinds(t)).toEqual([])
    e.missed = 0
    e.numerator = null
    e.denominator = null
    expect(await kinds(t)).toEqual([])
    e.numerator = 2
    e.denominator = 1
    t.bars.priceSplits[0]!.source = 'owner'
    expect(await kinds(t)).toEqual([])
    expect(await stateOf(t, e.id)).toBe('owner')
  })
})

describe('the order of the decisions', () => {
  test('prices changed, then not seen, then ratios differ, each kind by ticker', async () => {
    const t = setup()
    for (const tk of ['AAA', 'BBB', 'DDD']) await t.collected(tk, '2026-12-01')
    await t.collected('TQQQ', '2026-12-01')
    t.entry({ ticker: 'AAA' })
    t.bars.priceSplits.push({ ticker: 'AAA', effectiveOn: '2026-12-07' as ISODate, numerator: 3, denominator: 1, source: 'provider', recordedAt: 'x' })
    t.entry({ ticker: 'DDD' })
    t.entry({ ticker: 'BBB' })
    await t.hold('CCC', { factorPpm: 900_000 })
    const decisions = (await t.load(['DDD', 'CCC', 'BBB', 'AAA'])).decisions
    expect(decisions.map((d) => [d.kind, d.kind === 'prices-changed' ? d.ticker : d.entry.ticker])).toEqual([
      ['prices-changed', 'CCC'], ['not-seen', 'BBB'], ['not-seen', 'DDD'], ['ratios-differ', 'AAA'],
    ])
  })
})

describe('Prices changed', () => {
  test('a held ticker with no explanation: since when, the figures, the day it was told, and no context', async () => {
    const t = setup()
    await t.hold('TQQQ', { factorPpm: 1_800_000, compared: 40, differed: 33 })
    expect((await t.load()).decisions).toEqual([{
      kind: 'prices-changed', ticker: 'TQQQ', since: new Date(t.clock.ms).toISOString(), compared: 40, differed: 33, factorPpm: 1_800_000, context: null, askedAt: null,
    }])
    await t.bars.priceBarRepo.tickers.markAsked('TQQQ')
    expect((await t.load()).decisions[0]).toMatchObject({ askedAt: t.clock.ms })
  })

  test('a hold the calendar explains is no decision and is listed in the explanations; one whose explanation ran out is, with the context', async () => {
    const t = setup()
    t.entry({ effectiveOn: '2026-12-04' as ISODate })
    await t.hold('TQQQ')
    const open = await t.load()
    expect(open.decisions).toEqual([])
    expect(open.explanations).toEqual({ TQQQ: { kind: 'calendar', entryId: expect.any(Number), effectiveOn: '2026-12-04', numerator: 2, denominator: 1 } })
    const later = setup({ today: '2026-12-14' as ISODate })
    later.entry({ effectiveOn: '2026-12-04' as ISODate })
    await later.hold('TQQQ')
    const board = await later.load()
    expect(board.explanations).toEqual({})
    expect(board.decisions).toMatchObject([{ kind: 'prices-changed', context: { kind: 'calendar', effectiveOn: '2026-12-04' } }])
  })

  test('a recorded split the provider\'s candles have not followed explains it (lagging), and a hold with no figures is a decision', async () => {
    const t = setup()
    t.provider('2026-12-04')
    await t.hold('TQQQ', { factorPpm: 2_000_000 })
    expect((await t.load()).explanations).toEqual({ TQQQ: { kind: 'lagging', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 } })
    const none = setup()
    none.entry({ effectiveOn: '2026-12-04' as ISODate })
    await none.hold('TQQQ', { factorPpm: null, through: null })
    expect(await kinds(none)).toEqual(['prices-changed'])
  })

  test('only for a tracked ticker; a ticker that is not held has none', async () => {
    const t = setup()
    await t.hold('SOXL')
    await t.collected('TQQQ', '2026-12-01')
    expect(await kinds(t)).toEqual([])
    expect(await kinds(t, ['SOXL', 'tqqq'])).toEqual(['prices-changed'])
  })
})

describe('the entries and their states', () => {
  test('gone, dismissed, recorded, entered by the owner, needs a decision, waiting, upcoming: the first that holds', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-12-01')
    const gone = t.entry({ effectiveOn: '2026-11-12' as ISODate, missed: 2, dismissedAt: 1 })
    const dismissed = t.entry({ effectiveOn: '2026-11-13' as ISODate, dismissedAt: 1 })
    const recorded = t.entry({ effectiveOn: '2026-11-17' as ISODate })
    t.provider('2026-11-17')
    const owner = t.entry({ effectiveOn: '2026-11-23' as ISODate })
    t.provider('2026-11-23', { source: 'owner' })
    const decision = t.entry({ effectiveOn: '2026-12-02' as ISODate })
    const waiting = t.entry({ effectiveOn: '2026-12-09' as ISODate })
    const upcoming = t.entry({ effectiveOn: '2026-12-15' as ISODate })
    expect((await t.load()).entries.map((e) => [e.row.id, e.state])).toEqual([
      [gone.id, 'gone'], [dismissed.id, 'dismissed'], [recorded.id, 'recorded'], [owner.id, 'owner'], [decision.id, 'decision'], [waiting.id, 'waiting'], [upcoming.id, 'upcoming'],
    ])
  })

  test('an entry dated today is waiting; an entry watched until later is waiting too', async () => {
    const t = setup()
    await t.collected('TQQQ', '2026-12-01')
    const today = t.entry({ effectiveOn: TODAY })
    const watched = t.entry({ effectiveOn: '2026-12-02' as ISODate, askAfter: '2026-12-17' as ISODate })
    const states = (await t.load()).entries.map((e) => [e.row.id, e.state])
    expect(states).toEqual([[watched.id, 'waiting'], [today.id, 'waiting']])
  })

  test('only the tracked tickers\' entries, in day order', async () => {
    const t = setup()
    t.entry({ ticker: 'SOXL', effectiveOn: '2026-12-20' as ISODate })
    const a = t.entry({ effectiveOn: '2026-12-18' as ISODate })
    expect((await t.load()).entries.map((e) => e.row.id)).toEqual([a.id])
    expect((await t.load(['SOXL', 'TQQQ'])).entries.map((e) => e.row.effectiveOn)).toEqual(['2026-12-18', '2026-12-20'])
  })

  test('nothing is tracked: an empty board', async () => {
    const t = setup()
    t.entry()
    expect(await t.load([])).toEqual({ decisions: [], entries: [], explanations: {} })
  })
})
