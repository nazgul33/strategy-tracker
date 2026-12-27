import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/calendar'
import type { PriceSplitRow } from '../src/domain/repo-types'
import { holdContext, holdExplanation, type HoldFigures } from '../src/domain/split-decisions'
import { setup, TODAY } from './split-decisions-fixture'

// Today is Thursday 2026-12-10, as in split-decisions.test.ts.
type T = ReturnType<typeof setup>
const kinds = async (t: T, tracked?: string[]) => (await t.load(tracked)).decisions.map((d) => d.kind)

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

  test('only the tracked tickers\' entries, in day order; with nothing tracked the board is empty', async () => {
    const t = setup()
    t.entry({ ticker: 'SOXL', effectiveOn: '2026-12-20' as ISODate })
    const a = t.entry({ effectiveOn: '2026-12-18' as ISODate })
    expect((await t.load()).entries.map((e) => e.row.id)).toEqual([a.id])
    expect((await t.load(['SOXL', 'TQQQ'])).entries.map((e) => e.row.effectiveOn)).toEqual(['2026-12-18', '2026-12-20'])
    expect(await t.load([])).toEqual({ decisions: [], entries: [], explanations: {} })
  })
})

// The hold kept Thursday 2026-12-03 at twice the provider's prices; the provider recorded a 2-for-1 of Tuesday 12-08, so the stored
// candles are adjusted and the provider's are not yet (a lagging split).
const day = (d: string) => d as ISODate
const split = (effectiveOn: string): PriceSplitRow => ({ ticker: 'TQQQ', effectiveOn: day(effectiveOn), numerator: 2, denominator: 1, source: 'provider', recordedAt: 'x' })
const figures = (restartedOn: string | null, o: Partial<HoldFigures> = {}): HoldFigures => ({
  through: day('2026-12-03'), factorPpm: 2_000_000, restartedOn: restartedOn === null ? null : day(restartedOn), entries: [], splits: [split('2026-12-08')], today: day('2026-12-09'), ...o,
})

describe('the context of a hold that was started again', () => {
  test('a restarted hold has no explanation but its context is the lagging split with restartedOn', () => {
    const restarted = figures('2026-12-07') // three trading days before 12-08 are 12-07, 12-04 and 12-03
    expect(holdExplanation(restarted)).toBeNull()
    expect(holdContext(restarted)).toEqual({ kind: 'lagging', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, restartedOn: '2026-12-07' })
  })

  test('a hold that was not restarted near the split has the plain context, with no restartedOn', () => {
    for (const restartedOn of [null, '2026-12-02', '2026-12-08']) {
      expect(holdExplanation(figures(restartedOn)), `restarted on ${restartedOn}`).toEqual({ kind: 'lagging', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
      expect(holdContext(figures(restartedOn)), `restarted on ${restartedOn}`).toEqual({ kind: 'lagging', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
    }
  })

  test('a restarted hold with no recorded split in reach has no context', () => {
    expect(holdContext(figures('2026-12-07', { splits: [] }))).toBeNull()
  })
})
