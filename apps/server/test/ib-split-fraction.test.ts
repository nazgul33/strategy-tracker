import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { noticeSplitFractions, tellSplitFraction, type IbFractionMove, noticePremarketFraction } from '../src/wire/ib-split-fraction'
import { testJumpNow } from '../src/wire/split-jump'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { IB_PREV, IB_TODAY, addIbRun, ibFill, ibRunInput, noneCorrection, seedCloses, seedRef } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const FRI = '2026-12-04'
const NONE = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
/** $100.00 → $80.00 on IB_PREV: a 5-for-4 split. */
const MOVE: IbFractionMove = { before: 1_000_000n, after: 800_000n, from: FRI, day: IB_PREV }

let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
let logs: ReturnType<typeof spyOn<typeof console, 'log'>>
beforeEach(() => {
  errors = spyOn(console, 'error').mockImplementation(() => {})
  logs = spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { errors.mockRestore(); logs.mockRestore() })

type Setup = Awaited<ReturnType<typeof premarketSetup>>

/** The run holds 10 shares bought on FRI at $100.00; the closes are $100.00 on FRI and $80.00 on IB_PREV. */
async function holding(): Promise<Setup> {
  const s = await premarketSetup()
  await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], [IB_PREV, 800_000n]])
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, FRI)
  return s
}
const envOf = (s: Setup) => ({
  repos: s.f.repos, today: s.deps.today, now: s.deps.now,
  notify: { allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.deps.repos.notificationRepo }, lang: 'en' as const,
})
const runsOf = (s: Setup) => s.f.repos.ibRunRepo.list()
const tell = async (s: Setup, move: IbFractionMove = MOVE) => tellSplitFraction(envOf(s), 'TQQQ', await runsOf(s), move)
const fractionMessages = (s: Setup) => s.sent.filter((m) => m.startsWith('TQQQ: prices moved like'))
const text = (runs: string, over: Record<string, string | number> = {}) =>
  t('ib-split-fraction', 'en', { ticker: 'TQQQ', num: 5, den: 4, date: IB_PREV, before: '$100.00', after: '$80.00', runs, ...over })

describe('a fractional move is told once and holds nothing', () => {
  test('closes 1_000_000n → 800_000n: one ib-split-fraction message (5-for-4, date IB_PREV, $100.00 → $80.00, the run named), orders sent as planned, a mark per run', async () => {
    const s = await holding()
    await seedRef(s.f, IB_TODAY, 800_000n)
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 1 })
    expect(s.sent).toHaveLength(2)
    expect(s.sent[0]).toBe(text(`#${s.runId} Tq`))
    expect(s.sent[1]).toContain('Tq')
    expect(s.sent[1]).not.toContain('prices moved like')
    expect(s.f.ib.notices).toEqual([{ runId: s.runId, tradeDate: IB_PREV, kind: 'split-fraction' }])
    expect(s.f.notifications.filter((n) => n.text.startsWith('TQQQ: prices moved like')).map((n) => n.runId)).toEqual([null])
    expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.ib.holds).toEqual([])
    expect(s.kinds()).toEqual(['morning'])
  })

  test('the 05:00 pass and the next morning\'s closes comparison of the same split say nothing again', async () => {
    const s = await holding()
    s.price.value = 800_000n
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 1 })
    expect(fractionMessages(s)).toEqual([text(`#${s.runId} Tq`, { date: IB_TODAY })])
    expect(await s.pass('05:00')).toEqual(NONE)
    expect(fractionMessages(s)).toHaveLength(1)
    // The next morning's closes (IB_PREV $100.00, IB_TODAY $80.00) show the same split, day IB_TODAY.
    await seedCloses(s.f, 'TQQQ', [[IB_TODAY, 800_000n]])
    const before = s.sent.length
    await noticeSplitFractions(s.deps, await runsOf(s), '2026-12-09', new Set())
    expect(s.sent).toHaveLength(before)
    expect(s.f.ib.notices).toEqual([{ runId: s.runId, tradeDate: IB_TODAY, kind: 'split-fraction' }])
  })

  test('the pre-market 800_000n against the last close 1_000_000n: one message for split day today', async () => {
    const s = await holding()
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
    s.price.value = 800_000n
    expect(await s.pass('04:30')).toEqual({ ...NONE, sent: 1 })
    expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 800_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
    expect(s.sent).toHaveLength(2)
    expect(s.sent[0]).toBe(text(`#${s.runId} Tq`, { date: IB_TODAY }))
    expect(s.f.ib.notices).toEqual([{ runId: s.runId, tradeDate: IB_TODAY, kind: 'split-fraction' }])
    expect(await s.f.repos.ibRunRepo.get(s.runId)).toMatchObject({ status: 'active' })
  })

  test('a price stored from the 04:00 candle tells too, once', async () => {
    const s = await holding()
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
    s.at('10:03')
    s.candle(800_000n)
    await testJumpNow(pauseDepsOf(s.deps), 'TQQQ')
    await testJumpNow(pauseDepsOf(s.deps), 'TQQQ')
    expect(fractionMessages(s)).toEqual([text(`#${s.runId} Tq`, { date: IB_TODAY })])
  })
})

describe('what suppresses it and whom it names', () => {
  test.each([
    ['a provider\'s split dated after the earlier day', { provider: IB_PREV }],
    ['an owner\'s split on the split day', { owner: IB_PREV }],
    ['an open calendar entry near the day', { entry: { ticker: 'TQQQ', effectiveOn: IB_TODAY } }],
  ] as const)('suppressed by %s', async (_name, how) => {
    const s = await holding()
    if ('provider' in how) await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: how.provider, numerator: 5, denominator: 4 }, [])
    if ('owner' in how) await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: how.owner, numerator: 5, denominator: 4 })
    if ('entry' in how) s.f.cal.seed([how.entry])
    expect(await tell(s)).toBe(false)
    expect(s.sent).toEqual([])
    expect(s.f.ib.notices).toEqual([])
  })

  test.each([
    ['a split dated on the earlier price\'s day', async (s: Setup) => { await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: FRI, numerator: 2, denominator: 1 }, []) }],
    ['a dismissed calendar entry', async (s: Setup) => { s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, dismissedAt: Date.now() }]) }],
    ['a gone calendar entry', async (s: Setup) => { s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: IB_TODAY, missed: 2 }]) }],
    ['a calendar entry far from the day', async (s: Setup) => { s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-21' }]) }],
  ])('not suppressed by %s', async (_name, arrange) => {
    const s = await holding()
    await arrange(s)
    expect(await tell(s)).toBe(true)
    expect(fractionMessages(s)).toHaveLength(1)
  })

  test('no run named: no shares that morning, a correction on or after the day, or a mark: nothing sent', async () => {
    const flat = await premarketSetup()
    expect(await tell(flat)).toBe(false)
    const answered = await holding()
    await noneCorrection(answered.f, answered.runId, IB_PREV)
    expect(await tell(answered)).toBe(false)
    const marked = await holding()
    await marked.f.repos.ibDayNoticeRepo.put(marked.runId, IB_PREV, 'split-fraction')
    expect(await tell(marked)).toBe(false)
    expect([...flat.sent, ...answered.sent, ...marked.sent]).toEqual([])
  })

  test('a cash correction on the day does not keep a run from being named; a fill dated on the day does not count as shares', async () => {
    const s = await holding()
    await s.f.repos.ibCorrectionRepo.insert({ runId: s.runId, kind: 'cash', effectiveOn: IB_PREV, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 100, note: null })
    expect(await tell(s)).toBe(true)
    const late = await premarketSetup()
    await ibFill(late.f, late.runId, 'buy', 10, 800_000n, IB_PREV)
    expect(await tell(late)).toBe(false)
  })

  test('active and paused runs are named, a closed one is not; only runs of the ticker', async () => {
    const s = await holding()
    const paused = await addIbRun(s.f, 'TQQQ', 'Pa')
    const closed = await addIbRun(s.f, 'TQQQ', 'Cl')
    const other = await addIbRun(s.f, 'SOXL', 'Ot')
    for (const id of [paused, closed, other]) await ibFill(s.f, id, 'buy', 10, 1_000_000n, FRI)
    await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
    await s.f.repos.ibRunRepo.updateStatus(closed, 'closed', null)
    expect(await tell(s)).toBe(true)
    expect(fractionMessages(s)).toEqual([text(`#${s.runId} Tq, #${paused} Pa`)])
    expect(s.f.ib.notices.map((n) => n.runId)).toEqual([s.runId, paused])
  })

  test('a stored reference of the regular session is compared too', async () => {
    const s = await holding()
    await seedCloses(s.f, 'TQQQ', [[IB_PREV, 1_000_000n]])
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 800_000n, source: 'regular' })
    await noticePremarketFraction(envOf(s), 'TQQQ', await runsOf(s), IB_TODAY)
    expect(fractionMessages(s)).toEqual([text(`#${s.runId} Tq`, { date: IB_TODAY })])
  })

  test('a call whose broadcast reached nobody writes no mark: a second call tells again, a third says nothing', async () => {
    const s = await holding()
    const env = envOf(s)
    const dead = { ...env, notify: { ...env.notify, notificationRepo: { insert: async () => { throw new Error('db down') } } } }
    expect(await tellSplitFraction(dead, 'TQQQ', await runsOf(s), MOVE)).toBe(false)
    expect(s.f.ib.notices).toEqual([])
    expect(await tell(s)).toBe(true)
    expect(s.f.ib.notices).toHaveLength(1)
    expect(await tell(s)).toBe(false)
  })
})

describe('which moves are fractions', () => {
  test('a whole-band move is no fraction (the split check owns it)', async () => {
    const s = await holding()
    expect(await tell(s, { ...MOVE, after: 500_000n })).toBe(false)
    expect(s.sent).toEqual([])
  })

  test('a 2.55 × prev move is splitBand\'s 1-for-3, never a 2-for-5 notice', async () => {
    const s = await holding()
    expect(await tell(s, { ...MOVE, after: 2_550_000n })).toBe(false)
    expect(s.sent).toEqual([])
    expect(s.f.ib.notices).toEqual([])
  })

  test('a 2.5 × prev move falls between the bands: a 2-for-5 notice', async () => {
    const s = await holding()
    expect(await tell(s, { ...MOVE, after: 2_500_000n })).toBe(true)
    expect(fractionMessages(s)).toEqual([text(`#${s.runId} Tq`, { num: 2, den: 5, after: '$250.00' })])
  })

  test('a move of 1% is nothing', async () => {
    const s = await holding()
    expect(await tell(s, { ...MOVE, after: 990_000n })).toBe(false)
  })
})

describe('a ticker with a pending reported split', () => {
  test('a ticker in the pass\'s pending set gets no notice although its closes moved by a fraction; without it the notice goes', async () => {
    const s = await holding()
    await noticeSplitFractions(s.deps, await runsOf(s), IB_TODAY, new Set(['TQQQ']))
    expect(s.sent).toEqual([])
    expect(s.f.ib.notices).toEqual([])
    await noticeSplitFractions(s.deps, await runsOf(s), IB_TODAY, new Set(['SOXL']))
    expect(fractionMessages(s)).toEqual([text(`#${s.runId} Tq`)])
  })
})

describe('a run on " tqqq " is named once', () => {
  test('two runs on one ticker, one with spaces and lower case: one message for the ticker, each run named once', async () => {
    const s = await holding()
    const spaced = await s.f.repos.ibRunRepo.create(ibRunInput(' tqqq ', 'T2'))
    await ibFill(s.f, spaced, 'buy', 10, 1_000_000n, FRI)
    await noticeSplitFractions(s.deps, await runsOf(s), IB_TODAY, new Set())
    expect(fractionMessages(s)).toEqual([text(`#${s.runId} Tq, #${spaced} T2`)])
    expect(s.f.ib.notices.map((n) => n.runId)).toEqual([s.runId, spaced])
  })

  test('a run alone on " tqqq " is named once, though the list holds it twice', async () => {
    const s = await premarketSetup()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'closed', null)
    const spaced = await s.f.repos.ibRunRepo.create(ibRunInput(' tqqq ', 'T2'))
    await ibFill(s.f, spaced, 'buy', 10, 1_000_000n, FRI)
    const run = (await s.f.repos.ibRunRepo.get(spaced))!
    expect(await tellSplitFraction(envOf(s), 'tqqq', [run, run], MOVE)).toBe(true)
    expect(fractionMessages(s)).toEqual([text(`#${spaced} T2`)])
  })
})
