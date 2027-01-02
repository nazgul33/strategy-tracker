import { describe, expect, test } from 'bun:test'
import { takeBackSplit } from '../src/domain/run-split-answer'
import { manualMrFill } from '../src/domain/mr/booking'
import { runMorningPipeline } from '../src/pipeline/day'
import { silentNotifier } from './booking-fakes'
import { NEW, OLD, PREV, TODAY, mrSplit, nyAt, type MrSplit } from './mr-split-fixture'
import { quietConsole } from './split-events-fixture'

quietConsole()

const SENT = { kind: 'sent', same: false } as const
const SAME = { kind: 'sent', same: true } as const
const none = (why: 'prices-pending' | 'before-morning' | 'after-close' | 'not-trading') => ({ kind: 'none' as const, why })
const VOIDED = [['cancelled', 'split'], ['cancelled', 'split']]
const OPEN_AGAIN = [['open', null], ['open', null]]
const CONFIRM = { kind: 'confirmed' } as const
const NO_SPLIT = { kind: 'none' } as const
const EDITED = { kind: 'edited', sharesAfter: 60, cashInLieuCents: 0, numerator: 2, denominator: 1 } as const

/** The split stopped the run and voided its two rows. */
async function paused(m: MrSplit) {
  await m.pass()
  expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
  expect(m.rowStates()).toEqual(VOIDED)
}

/** The day's orders in the terms after the split: 30 @ 66.00 is 60 @ 33.00. */
async function newTerms(m: MrSplit) {
  expect(await m.send()).toEqual(SENT)
  expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  expect(m.openOf('buy_loc').map((o) => o[1])).toEqual([309_900n])
}

/** "No split": the two voided rows are the day's orders again, with no new row. */
async function oldRows(m: MrSplit) {
  expect(await m.send()).toEqual(SAME)
  expect(m.rowStates()).toEqual(OPEN_AGAIN)
  expect(m.openOf('sell_loc')).toEqual([[30, 660_000n]])
  expect(m.openOf('buy_loc')).toEqual([[14, 612_000n]])
  expect(m.sent.at(-1)).toStartWith('Nothing changed. Place again only what you cancelled.\n')
  expect(m.sent.at(-1)).toContain('Last close: 62.00 (2027-02-09)')
  expect(m.sent.at(-1)).toContain('Sell  LOC  30 sh  @ 66.00')
}

async function answered(m: MrSplit, input: Parameters<MrSplit['answer']>[0]) {
  await m.answer(input)
  expect(m.run()).toMatchObject({ status: 'active', pauseCause: null })
}

describe('the rows of a split, mean reversion', () => {
  test('row 1: recorded, answered with figures', async () => {
    const m = await mrSplit()
    m.w.recorded()
    m.market.close = NEW
    await paused(m)
    await answered(m, CONFIRM)
    await newTerms(m)
  })

  test('row 1: recorded, "no split"', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await paused(m)
    await answered(m, NO_SPLIT)
    await oldRows(m)
  })

  test('row 2: pending, answered with figures: the orders wait for the record', async () => {
    const m = await mrSplit()
    m.w.pending()
    await paused(m)
    await answered(m, CONFIRM)
    expect(await m.send()).toEqual(none('prices-pending'))
    expect(m.rowStates()).toEqual(VOIDED)
    m.w.f.pendingSplits.length = 0
    m.w.recorded()
    m.market.close = NEW
    await newTerms(m)
  })

  test('row 2: pending, "no split": the voided rows at once', async () => {
    const m = await mrSplit()
    m.w.pending()
    await paused(m)
    await answered(m, NO_SPLIT)
    await oldRows(m)
  })

  test('row 3: due with a ratio', async () => {
    const m = await mrSplit()
    m.w.due()
    await paused(m)
    await answered(m, CONFIRM)
    await newTerms(m)
  })

  test('row 3: due without a ratio: figures need one', async () => {
    const m = await mrSplit()
    m.w.due(TODAY, null, null)
    await paused(m)
    await expect(m.answer(CONFIRM)).rejects.toMatchObject({ kind: 'split-ratio-needed' })
    await answered(m, EDITED)
    await newTerms(m)
  })

  test('row 3: due without a ratio, "no split"', async () => {
    const m = await mrSplit()
    m.w.due(TODAY, null, null)
    await paused(m)
    await answered(m, NO_SPLIT)
    await oldRows(m)
  })

  test('row 4: the jump, answered with a typed 2 for 1', async () => {
    const m = await mrSplit()
    m.w.price(TODAY, NEW)
    await paused(m)
    expect(await m.events()).toMatchObject([{ found: 'jump', numerator: null }])
    await answered(m, EDITED)
    await newTerms(m)
  })

  test('row 4: the jump, "no split"', async () => {
    const m = await mrSplit()
    m.w.price(TODAY, NEW)
    await paused(m)
    await answered(m, NO_SPLIT)
    await oldRows(m)
  })

  test('row 5: the split the owner entered, its closes still in the old terms', async () => {
    const m = await mrSplit()
    m.w.recorded(TODAY, 2, 1, 'owner')
    await paused(m)
    await answered(m, CONFIRM)
    await newTerms(m)
  })

  test('row 6: his split removed before an answer: the event is gone, and Resume plans', async () => {
    const m = await mrSplit()
    m.w.recorded(TODAY, 2, 1, 'owner')
    await paused(m)
    m.w.f.priceSplits.length = 0
    await m.pass()
    expect(await m.events()).toMatchObject([{ closedBy: 'gone' }])
    expect(m.run().status).toBe('paused')
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SENT })
    expect(m.openOf('sell_loc')).toEqual([[30, 660_000n]])
    expect(m.rowStates()).toEqual([...VOIDED, ...OPEN_AGAIN])
  })

  /** Answered and planned on the new terms, then the split he had entered is removed: the new rows are voided. */
  async function removedAfterAnswer() {
    const m = await mrSplit()
    m.w.recorded(TODAY, 2, 1, 'owner')
    await paused(m)
    const answer = await m.answer(CONFIRM)
    await newTerms(m)
    m.w.f.priceSplits.length = 0
    await m.pass()
    expect(await m.events()).toMatchObject([{ found: 'removed', closedAt: null }])
    expect(m.run()).toMatchObject({ status: 'paused', pauseCause: 'split' })
    expect(m.rowStates()).toEqual([...VOIDED, ...VOIDED])
    return { m, answer }
  }

  test('row 6: removed after an answer: Resume goes on with the answer', async () => {
    const { m } = await removedAfterAnswer()
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SENT })
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })

  test('row 6: removed after an answer: the answer taken back, then Resume plans from 30 shares', async () => {
    const { m, answer } = await removedAfterAnswer()
    await takeBackSplit(m.w.repos, await m.ref(), answer.id, TODAY, Math.floor(m.clock.at.getTime() / 1000))
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SENT })
    expect(m.openOf('sell_loc')).toEqual([[30, 660_000n]])
  })

  test('row 7: an open event takes a new ratio and is asked again', async () => {
    const m = await mrSplit()
    m.w.recorded(TODAY, 2, 1, 'owner')
    await paused(m)
    await m.w.repos.splitEventRepo.setAsked(m.id, TODAY, 1)
    m.w.f.priceSplits[0]!.numerator = 3
    m.sent.length = 0
    await m.pass()
    expect(m.sent).toEqual([expect.stringContaining('The split of TQQQ on 2027-02-10 is 3 for 1 now, not 2 for 1.')])
    expect(m.sent[0]).toContain('How many do you hold now?')
    const [event] = await m.events()
    expect(event).toMatchObject({ numerator: 3, denominator: 1, closedAt: null })
    expect(event!.askedAt).toBeGreaterThan(1)
    expect(m.rowStates()).toEqual(VOIDED)
  })

  test('row 7: an answered split takes a new ratio: nothing changes', async () => {
    const m = await mrSplit()
    m.w.recorded(TODAY, 2, 1, 'owner')
    await paused(m)
    await answered(m, CONFIRM)
    await newTerms(m)
    const before = await m.events()
    m.w.f.priceSplits[0]!.numerator = 3
    await m.pass()
    expect(await m.events()).toEqual(before)
    expect(m.run().status).toBe('active')
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })

  /** "No split" on a calendar entry, the old rows opened again, then the provider records the split. */
  async function recordedAfterNoSplit() {
    const m = await mrSplit()
    m.w.due()
    await paused(m)
    await answered(m, NO_SPLIT)
    await oldRows(m)
    m.w.recorded()
    await paused(m)
    return m
  }

  test('row 8: recorded after his "no split": paused once more, and figures plan', async () => {
    const m = await recordedAfterNoSplit()
    m.market.close = NEW
    await answered(m, CONFIRM)
    await newTerms(m)
  })

  test('row 8: "no split" once more gives the old rows again, and the same record stops nothing', async () => {
    const m = await recordedAfterNoSplit()
    await answered(m, NO_SPLIT)
    await oldRows(m)
    const before = await m.events()
    await m.pass()
    expect(await m.events()).toEqual(before)
    expect(m.run().status).toBe('active')
    expect(m.rowStates()).toEqual(OPEN_AGAIN)
  })

  test('row 27: at 06:00 nothing is voided, his answer is before the morning, and the 07:30 job plans', async () => {
    const m = await mrSplit({ rows: 'yesterday', time: '06:00' })
    m.w.recorded()
    m.market.close = NEW
    await m.pass()
    expect(await m.events()).toMatchObject([{ voidedIds: [] }])
    await answered(m, CONFIRM)
    expect(await m.send()).toEqual(none('before-morning'))
    expect(m.orders()).toHaveLength(2)
    m.clock.at = nyAt('07:30')
    expect(await runMorningPipeline(m.deps)).toBe('sent')
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })

  test('row 28: at 16:05 the rows stay open, and his answer is after the close', async () => {
    const m = await mrSplit({ time: '16:05' })
    m.w.recorded()
    await m.pass()
    expect(m.run().status).toBe('paused')
    expect(m.rowStates()).toEqual(OPEN_AGAIN)
    await answered(m, CONFIRM)
    expect(await m.send()).toEqual(none('after-close'))
    expect(m.rowStates()).toEqual(OPEN_AGAIN)
  })

  test.each([
    ['a Saturday', '2027-02-13', '10:00'],
    ['a holiday', '2027-02-15', '10:00'],
  ])('row 29: %s is not a trading day', async (_name, day, time) => {
    const m = await mrSplit({ rows: 'none' })
    m.clock.at = nyAt(time, day)
    m.w.recorded()
    await m.pass()
    await answered(m, CONFIRM)
    expect(await m.send()).toEqual(none('not-trading'))
    expect(m.orders()).toEqual([])
  })

  test('row 29: on an early-close day the window ends at its 13:00 close', async () => {
    const m = await mrSplit({ rows: 'none' })
    m.clock.at = nyAt('13:05', '2027-11-26')
    expect(await m.send()).toEqual(none('after-close'))
  })

  test('after the close a fill of the split\'s day is refused until he answers, then books on its open row', async () => {
    const m = await mrSplit({ time: '16:05' })
    m.w.recorded()
    await m.pass()
    const deps = { repos: m.w.repos, today: TODAY, notify: silentNotifier }
    const fill = () => manualMrFill(m.id, { side: 'buy', shares: 28, price: '30.60', filledOn: TODAY, bucketIdx: null }, deps)
    await expect(fill()).rejects.toMatchObject({ kind: 'split-held' })
    await answered(m, CONFIRM)
    await fill()
    expect(m.orders().find((o) => o.kind === 'buy_loc')!.status).toBe('filled')
    expect(m.w.f.fills.at(-1)).toMatchObject({ side: 'buy', shares: 28, filledOn: TODAY })
    expect(m.w.f.priceHistory).toContainEqual({ ticker: 'TQQQ', tradeDate: PREV, close: OLD })
  })
})
