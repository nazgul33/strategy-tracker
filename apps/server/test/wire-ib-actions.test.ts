import { describe, test, expect, spyOn } from 'bun:test'
import { DomainError } from '@st/core'
import { buildIbOrdersKeyboard } from '@st/telegram'
import type { IbAssumedDayView } from '../src/domain/ib/assumed-views'
import type { IbAssumedSplitView } from '../src/domain/ib/split-views'
import { makeIbActions } from '../src/wire/ib-actions'
import { ibOrderButtons } from '../src/wire/ib-orders'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibFill, ibRunInput, seedCloses } from './ib-day-fixture'
import { noHooks } from './no-hooks'

const FRI = '2026-12-04'
const PRESS = `ib:s:200001:${IB_TODAY}`
const CONFIRMED_EN = 'Tq  TQQQ — The 2-for-1 split of 2026-12-08 is booked as assumed. No figure changes.'
const CONFIRMED_KO = 'Tq  TQQQ — 2026-12-08의 2대 1 분할을 가정대로 기록했습니다. 수치는 바뀌지 않습니다.'
const ALREADY = 'That split is already answered.'
const GONE = 'There is no such split to answer any more.'
const FAILED = 'That did not work. Answer on the run page.'

/** Run 200001 on TQQQ since Friday holding 10 shares, at 04:15 New York on IB_TODAY; `split` records a 2-for-1 provider's split for that day. */
async function setup(o: { lang?: 'en' | 'ko'; split?: boolean } = {}) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  f.ib.cycles[0]!.startDate = FRI
  await ibFill(f, runId, 'buy', 10, 500_000n, FRI)
  await seedCloses(f, 'TQQQ', [[FRI, 500_000n], [IB_PREV, 500_000n]])
  if (o.split !== false) await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
  const sent: [string, string][] = []
  const actions = makeIbActions({
    splitHooks: noHooks,
    repos: f.repos, allowedChatIds: ['c1'], lang: o.lang ?? 'en', today: () => IB_TODAY, now: () => new Date(`${IB_TODAY}T09:15:00Z`),
    send: async (chatId, text) => { sent.push([chatId, text]) },
  })
  return { f, runId, sent, press: (data: string, chatId = 'c1') => actions.onIbAction(chatId, data) }
}

/** Runs `fn` with console.error captured, and answers what was logged. */
async function logged(fn: () => Promise<void>): Promise<unknown[][]> {
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    await fn()
    return errors.mock.calls.map((c) => [...c])
  } finally {
    errors.mockRestore()
  }
}

describe('onIbAction: the "Split as assumed" button', () => {
  test('books the recorded split as the run\'s answer and says so in the chat that pressed', async () => {
    const s = await setup()
    expect(s.runId).toBe(200001)
    await s.press(PRESS, 'c9')
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(s.f.ib.corrections[0]).toMatchObject({ runId: s.runId, kind: 'split', effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 })
    expect(s.sent).toEqual([['c9', CONFIRMED_EN]])
  })

  test('the confirmation in Korean', async () => {
    const s = await setup({ lang: 'ko' })
    await s.press(PRESS)
    expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'split', ratioNum: 2, ratioDen: 1 })
    expect(s.sent).toEqual([['c1', CONFIRMED_KO]])
  })

  test('the confirmation carries the recorded ratio of a reverse split', async () => {
    const s = await setup({ split: false })
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_PREV, numerator: 1, denominator: 5 })
    await s.press(`ib:s:${s.runId}:${IB_PREV}`)
    expect(s.f.ib.corrections[0]).toMatchObject({ kind: 'split', effectiveOn: IB_PREV, ratioNum: 1, ratioDen: 5 })
    expect(s.sent).toEqual([['c1', 'Tq  TQQQ — The 1-for-5 split of 2026-12-07 is booked as assumed. No figure changes.']])
  })

  test('a second press answers ib-split-already and books nothing more', async () => {
    const s = await setup()
    await s.press(PRESS)
    expect(await logged(() => s.press(PRESS))).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(s.sent.map(([, text]) => text)).toEqual([CONFIRMED_EN, ALREADY])
  })

  test('a split answered another way answers ib-split-already', async () => {
    const s = await setup()
    await s.f.repos.ibCorrectionRepo.insert({ runId: s.runId, kind: 'none', effectiveOn: IB_TODAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null })
    await s.press(PRESS)
    expect(s.f.ib.corrections.map((c) => c.kind)).toEqual(['none'])
    expect(s.sent).toEqual([['c1', ALREADY]])
  })

  test('an unknown run answers ib-split-gone', async () => {
    const s = await setup()
    expect(await logged(() => s.press(`ib:s:999:${IB_TODAY}`))).toEqual([])
    expect(s.f.ib.corrections).toEqual([])
    expect(s.sent).toEqual([['c1', GONE]])
  })

  test('a day with no recorded split answers ib-split-gone', async () => {
    const s = await setup()
    expect(await logged(() => s.press(`ib:s:${s.runId}:${IB_PREV}`))).toEqual([])
    const none = await setup({ split: false })
    await none.press(PRESS)
    expect([s.f.ib.corrections, none.f.ib.corrections]).toEqual([[], []])
    expect([s.sent, none.sent]).toEqual([[['c1', GONE]], [['c1', GONE]]])
  })

  test('any other failure answers ib-action-failed and is logged', async () => {
    const s = await setup()
    s.f.repos.ibCorrectionRepo.insert = async () => { throw new Error('db down') }
    expect(await logged(() => s.press(PRESS))).toEqual([['ib action failed:', { runId: s.runId, effectiveOn: IB_TODAY }, 'Error: db down']])
    expect(s.f.ib.corrections).toEqual([])
    expect(s.sent).toEqual([['c1', FAILED]])
  })

  test('a press refused ib-split-answer-first answers why, with the run, ratio and day, and is not logged as a failure', async () => {
    const s = await setup()
    s.f.repos.ibCorrectionRepo.insert = async () => { throw new DomainError('ib-split-answer-first') }
    expect(await logged(() => s.press(PRESS))).toEqual([])
    expect(s.f.ib.corrections).toEqual([])
    expect(s.sent).toEqual([['c1', `Tq  TQQQ — Not booked: the assumed 2-for-1 split of ${IB_TODAY} leaves the run's books below zero. Answer it on the run's page: fix shares and price, or no split.`]])
  })

  test('a refusal of another kind answers ib-action-failed and is logged by its kind', async () => {
    const s = await setup({ split: false })
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-09', numerator: 2, denominator: 1 }, [])
    expect(await logged(() => s.press(`ib:s:${s.runId}:2026-12-09`))).toEqual([
      ['ib action failed:', { runId: s.runId, effectiveOn: '2026-12-09' }, 'correction-date-in-future'],
    ])
    expect(s.f.ib.corrections).toEqual([])
    expect(s.sent).toEqual([['c1', FAILED]])
  })

  test('a run that cannot be read answers ib-action-failed', async () => {
    const s = await setup()
    s.f.repos.ibRunRepo.get = async () => { throw new Error('db down') }
    expect(await logged(() => s.press(PRESS))).toEqual([['ib action failed:', { runId: s.runId, effectiveOn: IB_TODAY }, 'Error: db down']])
    expect(s.sent).toEqual([['c1', FAILED]])
  })

  test.each([
    'ib:s:5:2026-13-40', 'ib:x:abc', `ib:s:200001:${IB_TODAY}:x`, `ib:s:abc:${IB_TODAY}`, `ib:s::${IB_TODAY}`, `ib:s:200001:${IB_TODAY}\n`,
    `ib:s:99999999999999999999:${IB_TODAY}`, `ib:s:0:${IB_TODAY}`, 'ib:', 'ib:s:200001',
  ])('%j answers ib-action-failed and reads nothing', async (data) => {
    const s = await setup()
    let reads = 0
    const get = s.f.repos.ibRunRepo.get
    s.f.repos.ibRunRepo.get = async (id) => { reads++; return get(id) }
    expect(await logged(() => s.press(data))).toEqual([])
    expect(reads).toBe(0)
    expect(s.f.ib.corrections).toEqual([])
    expect(s.sent).toEqual([['c1', FAILED]])
  })

  test('a failed reply after the booking is not answered by ib-action-failed', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    const tried: string[] = []
    const actions = makeIbActions({
      splitHooks: noHooks,
      repos: f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => IB_TODAY, now: () => new Date(`${IB_TODAY}T09:15:00Z`),
      send: async (_chatId, text) => { tried.push(text); throw new Error('telegram down') },
    })
    await expect(actions.onIbAction('c1', `ib:s:${runId}:${IB_TODAY}`)).rejects.toThrow('telegram down')
    expect(f.ib.corrections).toHaveLength(1)
    expect(tried).toEqual(['Tq  TQQQ — The 2-for-1 split of 2026-12-08 is booked as assumed. No figure changes.'])
  })
})

describe('ibOrderButtons', () => {
  const split = (effectiveOn: string): IbAssumedSplitView =>
    ({ effectiveOn, ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 10, avgBefore: 1_000_000n, shares: 20, avg: 500_000n })
  const day = (date: string, flag: IbAssumedDayView['flag'] = null): IbAssumedDayView => ({ date, close: 105_000n, high: null, flag, open: true, rows: [], book: [] })
  const FILLS_EN = [{ text: 'Filled as assumed', callback_data: `ib:f:7:${IB_PREV}` }]

  test('nothing assumed: no extra', () => {
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [], assumedDays: [] }, 'en')).toBeUndefined()
  })

  test('one assumed split: one button with the plain label', () => {
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [split(IB_TODAY)], assumedDays: [] }, 'en')).toEqual({
      reply_markup: buildIbOrdersKeyboard(7, [{ effectiveOn: IB_TODAY, label: 'Split as assumed' }], null),
    })
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [split(IB_TODAY)], assumedDays: [] }, 'ko')).toEqual({
      reply_markup: { inline_keyboard: [[{ text: '가정대로 분할', callback_data: `ib:s:7:${IB_TODAY}` }]] },
    })
  })

  test('several assumed splits: a row each with the dated label, in the order given', () => {
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [split('2026-12-03'), split(IB_TODAY)], assumedDays: [] }, 'en')).toEqual({
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Split as assumed (2026-12-03)', callback_data: 'ib:s:7:2026-12-03' }],
          [{ text: 'Split as assumed (2026-12-08)', callback_data: 'ib:s:7:2026-12-08' }],
        ],
      },
    })
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [split('2026-12-03'), split(IB_TODAY)], assumedDays: [] }, 'ko')!.reply_markup.inline_keyboard.map((row) => row[0]!.text)).toEqual([
      '가정대로 분할 (2026-12-03)', '가정대로 분할 (2026-12-08)',
    ])
  })

  test('an assumed day without a flag: the fills row alone, for the newest such day', () => {
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [], assumedDays: [day(FRI), day(IB_PREV)] }, 'en')).toEqual({ reply_markup: { inline_keyboard: [FILLS_EN] } })
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [], assumedDays: [day(FRI), day(IB_PREV, 'misfit')] }, 'en')).toEqual({
      reply_markup: { inline_keyboard: [[{ text: 'Filled as assumed', callback_data: `ib:f:7:${FRI}` }]] },
    })
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [], assumedDays: [day(IB_PREV)] }, 'ko')).toEqual({
      reply_markup: { inline_keyboard: [[{ text: '가정대로 체결', callback_data: `ib:f:7:${IB_PREV}` }]] },
    })
  })

  test('only flagged days: no extra', () => {
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [], assumedDays: [day(FRI, 'no-close'), day(IB_PREV, 'bad-log')] }, 'en')).toBeUndefined()
  })

  test('a split and an assumed day: the split row first, the fills row last', () => {
    expect(ibOrderButtons(7, { date: IB_TODAY, assumedSplits: [split(IB_TODAY)], assumedDays: [day(IB_PREV)] }, 'en')).toEqual({
      reply_markup: { inline_keyboard: [[{ text: 'Split as assumed', callback_data: `ib:s:7:${IB_TODAY}` }], FILLS_EN] },
    })
  })
})
