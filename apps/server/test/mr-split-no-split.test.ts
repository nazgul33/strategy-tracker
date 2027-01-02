import { describe, expect, test } from 'bun:test'
import { manualMrFill } from '../src/domain/mr/booking'
import { takeBackSplit } from '../src/domain/run-split-answer'
import { runMorningPipeline } from '../src/pipeline/day'
import { silentNotifier } from './booking-fakes'
import { TODAY, mrSplit, type MrSplit } from './mr-split-fixture'
import { quietConsole } from './split-events-fixture'

quietConsole()

const SENT = { kind: 'sent', same: false } as const
const SAME = { kind: 'sent', same: true } as const
const NO_SPLIT = { kind: 'none' } as const
const VOIDED = [['cancelled', 'split'], ['cancelled', 'split']]
const OPEN_AGAIN = [['open', null], ['open', null]]
const NOTHING_CHANGED = 'Nothing changed. Place again only what you cancelled.\n'

/** 60 shares pressed by mistake: the new list went out, then the answer was taken back. */
async function takenBack() {
  const m = await mrSplit()
  m.w.due()
  await m.pass()
  const answer = await m.answer({ kind: 'confirmed' })
  expect(await m.send()).toEqual(SENT)
  expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  await takeBackSplit(m.w.repos, await m.ref(), answer.id, TODAY, Math.floor(m.clock.at.getTime() / 1000))
  await m.answer(NO_SPLIT)
  return m
}

/**
 * He had paused the run; a due split voided the rows and he said "No split". The record then stops the run again, with nothing left to void.
 * `shares`: what the run holds when he says "No split" the second time.
 */
async function deniedTwice(between: (m: MrSplit) => Promise<unknown> = async () => {}, shares = 30) {
  const m = await mrSplit()
  await m.w.repos.runRepo.updateStatus(m.id, 'paused')
  m.w.due()
  await m.pass()
  await m.answer(NO_SPLIT)
  await between(m)
  m.w.recorded()
  await m.pass()
  expect(await m.events()).toMatchObject([{ voidedIds: [], closedAt: null }])
  await m.answer({ ...NO_SPLIT, sharesBefore: shares })
  return m
}

/** He had paused the run, the split voided the rows and he said "No split": they wait for his Resume. */
async function waiting() {
  const m = await mrSplit()
  m.w.recorded()
  await m.w.repos.runRepo.updateStatus(m.id, 'paused')
  await m.pass()
  await m.answer(NO_SPLIT)
  return m
}

const book = (m: MrSplit, side: 'buy' | 'sell', bucketIdx: number) => (
  m.w.repos.fillRepo.insert({ runId: m.id, bucketIdx, side, ticker: 'TQQQ', shares: 1, price: 612_000n, fee: 0, filledOn: TODAY, source: 'manual' })
)
/** A sell of bucket 1 (index 0) booked for real, so that the bucket's shares go down. */
const sell = (m: MrSplit, shares: number) => manualMrFill(
  m.id, { side: 'sell', shares, price: '66.00', filledOn: TODAY, bucketIdx: 0 }, { repos: m.w.repos, today: TODAY, notify: silentNotifier },
)

/** The two morning rows, open again, as the whole list that goes out. */
function reopened(m: MrSplit) {
  expect(m.rowStates()).toEqual(OPEN_AGAIN)
  expect(m.sent.at(-1)).toStartWith(NOTHING_CHANGED)
  expect(m.sent.at(-1)).toContain('Buy  LOC  14 sh  @ 61.20')
  expect(m.sent.at(-1)).toContain('Sell  LOC  30 sh  @ 66.00')
}

describe('"No split" opens the voided rows again when they are one list and no figures of today stand', () => {
  test('the first "No split": the rows are opened, "Nothing changed"', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.pass()
    await m.answer(NO_SPLIT)
    expect(await m.send()).toEqual(SAME)
    reopened(m)
  })

  test('a take-back after a new list went out: the voided rows are two lists, and one is planned from the books', async () => {
    const m = await takenBack()
    expect(await m.send()).toEqual(SENT)
    expect(m.openOf('sell_loc')).toEqual([[30, 660_000n]])
    expect(m.openOf('buy_loc').map((o) => o[1])).toEqual([619_900n])
    expect(m.rowStates().slice(0, 4)).toEqual([...VOIDED, ...VOIDED])
    expect(m.sent.at(-1)).not.toStartWith(NOTHING_CHANGED)
  })

  test('a take-back while the split is pending: the rows are opened at once', async () => {
    const m = await mrSplit()
    m.w.pending()
    await m.pass()
    const answer = await m.answer({ kind: 'confirmed' })
    expect(await m.send()).toEqual({ kind: 'none', why: 'prices-pending' })
    await takeBackSplit(m.w.repos, await m.ref(), answer.id, TODAY, Math.floor(m.clock.at.getTime() / 1000))
    await m.answer(NO_SPLIT)
    expect(await m.send()).toEqual(SAME)
    reopened(m)
  })

  test('a second "No split" with no fill: the rows are opened, "Nothing changed"', async () => {
    const m = await deniedTwice()
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SAME })
    reopened(m)
  })

  test('a second "No split" with the sell filled: the buy is opened, the sold row is left out, and no row is new', async () => {
    const m = await deniedTwice((x) => sell(x, 30), 0)
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SAME })
    expect(m.rowStates()).toEqual([['open', null], ['cancelled', 'split']])
    expect(m.sent.at(-1)).toStartWith(NOTHING_CHANGED)
    expect(m.sent.at(-1)).toContain('Buy  LOC  14 sh  @ 61.20')
    expect(m.sent.at(-1)).not.toContain('Sell  LOC')
  })

  test('after a take-back with a fill of today nothing goes out, and the voided orders carry no figures after a split', async () => {
    const m = await takenBack()
    await book(m, 'sell', 0)
    const answer = await m.send()
    expect(answer).toMatchObject({ kind: 'fill', numerator: null, denominator: null })
    expect(answer.kind === 'fill' && answer.voided.map((o) => o.then)).toEqual([null, null])
    expect(m.orders()).toHaveLength(4)
  })

  /** One list of voided rows, and a stored answer of another split with this kind, given then. */
  async function withAnswer(kind: 'edited' | 'auto', givenAt: string) {
    const m = await mrSplit()
    m.w.recorded()
    await m.pass()
    await m.answer(NO_SPLIT)
    m.w.answer(m.id, { effectiveOn: '2027-01-20', kind, createdAtMs: Date.parse(givenAt) })
    return m
  }

  test.each(['edited', 'auto'] as const)('an answer with figures given today (%s) stands: a list is planned from the books', async (kind) => {
    const m = await withAnswer(kind, '2027-02-10T15:00:00Z')
    expect(await m.send()).toEqual(SENT)
    expect(m.rowStates()).toEqual([...VOIDED, ...OPEN_AGAIN])
  })

  test('one given yesterday does not count', async () => {
    const m = await withAnswer('edited', '2027-02-09T15:00:00Z')
    expect(await m.send()).toEqual(SAME)
    reopened(m)
  })
})

describe('the rows are opened all at once', () => {
  test('a failed write leaves every row voided, and the next job opens both and sends the whole list', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.pass()
    await m.answer(NO_SPLIT)
    const { orderRepo } = m.w.repos
    const { setStatus, reopen } = orderRepo
    let writes = 0
    orderRepo.setStatus = async (...args) => {
      if (++writes === 2) throw new Error('db down')
      await setStatus(...args)
    }
    orderRepo.reopen = async () => { throw new Error('db down') }
    await expect(m.send()).rejects.toThrow('db down')
    expect(m.rowStates()).toEqual(VOIDED)
    Object.assign(orderRepo, { setStatus, reopen })
    await runMorningPipeline(m.deps)
    expect(m.rowStates()).toEqual(OPEN_AGAIN)
    expect(m.sent.at(-1)).toStartWith(NOTHING_CHANGED)
    expect(m.sent.at(-1)).toContain('Buy  LOC  14 sh  @ 61.20')
    expect(m.sent.at(-1)).toContain('Sell  LOC  30 sh  @ 66.00')
  })
})

describe('a row that filled since "No split"', () => {
  test('a buy with a fill of today is left out of the reopening and the list', async () => {
    const m = await waiting()
    await book(m, 'buy', 1)
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SAME })
    expect(m.rowStates()).toEqual([['cancelled', 'split'], ['open', null]])
    expect(m.sent.at(-1)).toStartWith(NOTHING_CHANGED)
    expect(m.sent.at(-1)).not.toContain('Buy  LOC')
    expect(m.sent.at(-1)).toContain('Sell  LOC  30 sh  @ 66.00')
    expect(await m.send()).toEqual({ kind: 'none', why: 'already-out' })
  })

  test('a partly sold bucket keeps its sell row, as he placed it', async () => {
    const m = await waiting()
    await sell(m, 10)
    expect(await m.resume()).toEqual({ kind: 'resumed', today: SAME })
    reopened(m)
  })

  test('with every row filled nothing goes out, for the fills', async () => {
    const m = await waiting()
    await book(m, 'buy', 1)
    await sell(m, 30)
    expect(await m.resume()).toMatchObject({ kind: 'resumed', today: { kind: 'fill' } })
    expect(m.rowStates()).toEqual(VOIDED)
  })
})
