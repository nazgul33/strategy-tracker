import { describe, expect, test } from 'bun:test'
import { BAR_NOTICE_DAY } from '../src/wire/price-bars-notice'
import { quietly } from './split-recorder-fixture'
import { WED, setup } from './split-decisions-notice-fixture'

const UNEXPLAINED = (tickers: string) => `Price candles for ${tickers} are not being stored: the provider's prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page ("Needs your decision").`
const EXPLAINED = (tickers: string) => `Price candles for ${tickers} wait for a split to be recorded or for the provider's candles to follow it. Nothing to do.`
const DECISIONS = (items: string) => `Waiting for your decision on the Settings page ("Needs your decision"): ${items}.`

// the first message of the day is the daily one; the messages of newly opened decisions follow it
const daily = (sent: string[]) => sent[0]!

describe('the daily candle message and the split calendar', () => {
  test('a decision of the calendar alone, with no ticker behind, held or without candles, gives the message with its line', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    t.entry('AAA', '2026-12-10') // four trading days past, no report, no price change
    await t.run()
    expect(daily(t.sent)).toBe(DECISIONS('AAA (calendar)'))
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('a calendar that was never read, or last read three days ago, gives the message with its stale line even when nothing else is wrong', async () => {
    const never = await setup({ owner: ['AAA'], readAt: null })
    await never.seed('AAA')
    await never.run()
    expect(never.sent).toEqual(['The split calendar has not been read yet.'])

    const old = await setup({ owner: ['AAA'], readAt: '2026-12-13T09:15:00.000Z' })
    await old.seed('AAA')
    await old.run()
    expect(old.sent).toEqual(['The split calendar could not be read since 2026-12-13.'])
    expect(old.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('the date of the last read is New York\'s: a read at 02:00 UTC on the 14th was made on the 13th', async () => {
    const t = await setup({ owner: ['AAA'], readAt: '2026-12-14T02:00:00.000Z' })
    await t.seed('AAA')
    await t.run()
    expect(t.sent).toEqual(['The split calendar could not be read since 2026-12-13.'])
  })

  test('nothing wrong and a calendar read in the last two days: no message and no mark of the day', async () => {
    const t = await setup({ owner: ['AAA'] })
    await t.seed('AAA')
    t.entry('AAA', '2026-12-18') // upcoming: no decision
    await t.run()
    expect(t.sent).toEqual([])
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()
  })

  test('without the calendar\'s deps there is no decision line and no stale line, as before', async () => {
    const t = await setup({ owner: ['AAA'], readAt: null })
    t.deps.splitCalendar = undefined
    await t.seed('AAA')
    await t.run()
    expect(t.sent).toEqual([])
  })

  test('the lines in one message: behind, unexplained, explained, no candles, decisions, stale', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'], readAt: '2026-12-12T09:15:00.000Z' })
    await t.seed('AAA', '2026-12-10')
    t.script.silent.add('AAA')
    await t.hold('BBB', null, null) // no kept day: nothing explains it
    await t.hold('CCC') // kept 12-14 at half the price; an entry of 12-15 explains it through 12-22
    t.entry('CCC', '2026-12-15')
    await t.seed('DDD', null)
    t.script.answers.set('DDD', 'failed')
    await t.seed('EEE')
    t.entry('EEE', '2026-12-10')
    await quietly(() => t.run())
    expect(daily(t.sent).split('\n')).toEqual([
      'Price candles are behind for AAA: nothing new was stored for the last trading day. The app tries again every 30 minutes; the Settings page shows each ticker\'s state.',
      UNEXPLAINED('BBB'),
      EXPLAINED('CCC'),
      'No price candles could be fetched for DDD. Check the symbol on the Settings page; the app tries again every 30 minutes.',
      DECISIONS('EEE (calendar)'),
      'The split calendar could not be read since 2026-12-12.',
    ])
  })

  test('the decision line names the calendar items only, each ticker once, in ticker order; an unexplained hold is named by its own line', async () => {
    const t = await setup({ owner: ['BBB', 'AAA', 'CCC'] })
    await t.seed('AAA')
    await t.seed('BBB')
    await t.hold('CCC', null, null)
    t.entry('BBB', '2026-12-10')
    t.entry('BBB', '2026-12-09')
    t.entry('AAA', '2026-12-10')
    t.f.priceSplits.push({ ticker: 'AAA', effectiveOn: '2026-12-10', numerator: 3, denominator: 1, source: 'provider', recordedAt: 'x' })
    await t.run()
    expect(daily(t.sent).split('\n')).toEqual([UNEXPLAINED('CCC'), DECISIONS('AAA (calendar), BBB (calendar)')])
  })

  test('two held tickers split into the two lines by what each waits for', async () => {
    const t = await setup({ owner: ['AAA', 'BBB', 'CCC', 'DDD'] })
    await t.hold('AAA', null, null)
    await t.hold('BBB')
    t.entry('BBB', '2026-12-15')
    await t.hold('CCC')
    t.entry('CCC', '2026-12-15')
    await t.hold('DDD', null, null)
    await t.run()
    expect(daily(t.sent).split('\n')).toEqual([UNEXPLAINED('AAA, DDD'), EXPLAINED('BBB, CCC')])
  })

  test('the Korean texts when the digest language is ko', async () => {
    const t = await setup({ owner: ['AAA', 'BBB'], lang: 'ko', readAt: null })
    await t.seed('AAA')
    t.entry('AAA', '2026-12-10')
    await t.hold('BBB')
    t.entry('BBB', '2026-12-15')
    await t.run()
    const lines = daily(t.sent).split('\n')
    expect(lines).toHaveLength(3)
    expect(lines.map((l) => /[가-힣]/.test(l) && !l.includes('{'))).toEqual([true, true, true])
    expect(lines[1]).toContain('AAA (calendar)')
    expect(lines[0]).toContain('BBB')
  })

  test('a status or a calendar that cannot be read sends nothing and the run still answers its counts', async () => {
    const t = await setup({ owner: ['AAA'], readAt: null })
    await t.seed('AAA')
    t.deps.splitCalendar!.repo.listForTickers = async () => { throw new Error('calendar down') }
    const { out } = await quietly(() => t.run())
    expect(out).toMatchObject({ tickers: 1 })
    expect(t.f.settings[BAR_NOTICE_DAY]).toBeUndefined()
  })
})
