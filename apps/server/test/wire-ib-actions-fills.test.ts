import { describe, expect, test } from 'bun:test'
import { DomainError, emptyState } from '@st/core'
import { makeIbActions } from '../src/wire/ib-actions'
import { fillsSetup, logged, threeDays } from './ib-actions-fixture'
import { A_DAY, A_NEXT, DAY_ORDERS, order } from './ib-assumed-fixture'
import { FRI, WED, sellAtClose } from './ib-assumed-http-fixture'

const BOOKED_EN = 'Tq  TQQQ — Booked as assumed: 2026-12-04 (1 fill), 2026-12-07 (2 fills), 2026-12-08 (nothing filled).'
const BOOKED_KO = 'Tq  TQQQ — 가정대로 기록했습니다: 2026-12-04 (체결 1건), 2026-12-07 (체결 2건), 2026-12-08 (체결 없음).'
/** The answer to a press that finds nothing to book, which names the day the button named. */
const nothing = (through: string) => `Tq  TQQQ — Nothing is left to book as assumed up to ${through}.`
const GONE = 'There is nothing to book as assumed any more.'
const FAILED = 'That did not work. Settle on the run page.'
/** What a press booked: the stored fills after the first, which every case seeds. */
const booked = (s: Awaited<ReturnType<typeof fillsSetup>>) => s.f.ib.fills.slice(1).map((f) => [f.filledOn, f.side, f.shares, f.source, f.orderKind])

describe('onIbAction: the "Filled as assumed" button', () => {
  test('a press books the assumed days and says which, in the chat that pressed', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    expect(await logged(() => s.press(A_NEXT, 'c9'))).toEqual([])
    expect(booked(s)).toEqual([
      [FRI, 'sell', 10, 'assumed', 'quarter'], [A_DAY, 'sell', 75, 'assumed', 'take-profit'], [A_DAY, 'buy', 12, 'assumed', 'main'],
    ])
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_DAY, 'assumed'], [A_NEXT, 'assumed']])
    expect(s.messages).toEqual([{ chatId: 'c9', text: BOOKED_EN }])
    // The reply is an answer to the press, not a notice of the run.
    expect(s.f.notifications).toEqual([])
  })

  test('the reply in Korean', async () => {
    const s = await fillsSetup({ lang: 'ko' })
    await threeDays(s)
    await s.press(A_NEXT)
    expect(s.f.ib.fills).toHaveLength(4)
    expect(s.messages).toEqual([{ chatId: 'c1', text: BOOKED_KO }])
  })

  test('a second press says nothing is left and books nothing', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    await s.press(A_NEXT)
    const after = s.stored()
    expect(await logged(() => s.press(A_NEXT))).toEqual([])
    expect(s.stored()).toEqual(after)
    expect(s.f.ib.fills).toHaveLength(4)
    expect(s.texts()).toEqual([BOOKED_EN, nothing(A_NEXT)])
    const ko = await fillsSetup({ lang: 'ko' })
    await ko.press(A_NEXT)
    expect(ko.texts()).toEqual([`Tq  TQQQ — ${A_NEXT}까지 가정대로 기록할 것이 남아 있지 않습니다.`])
  })

  test('the button of an older message books the days up to its own; the newest button then books the rest', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    await s.press(FRI)
    expect(booked(s)).toEqual([[FRI, 'sell', 10, 'assumed', 'quarter']])
    expect(s.marks()).toEqual([[FRI, 'assumed']])
    await s.press(FRI)
    expect(s.f.ib.fills).toHaveLength(2)
    await s.press(A_NEXT)
    expect(s.f.ib.fills).toHaveLength(4)
    expect(s.texts()).toEqual([
      'Tq  TQQQ — Booked as assumed: 2026-12-04 (1 fill).',
      nothing(FRI),
      'Tq  TQQQ — Booked as assumed: 2026-12-07 (2 fills), 2026-12-08 (nothing filled).',
    ])
  })

  /** 100 shares booked; no close is stored for the Friday and for 12-03, whose orders were sent; the close of 12-07 fills the main buy. */
  async function flaggedDays(lang: 'en' | 'ko' = 'en') {
    const s = await fillsSetup({ lang })
    await s.hold(100)
    await s.sent('2026-12-03', sellAtClose(10))
    await s.sent(FRI, sellAtClose(10))
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n)
    return s
  }

  test('flagged days are named as left', async () => {
    const s = await flaggedDays()
    await s.press(A_DAY)
    expect(booked(s)).toEqual([[A_DAY, 'buy', 12, 'assumed', 'main']])
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    expect(s.texts()).toEqual(['Tq  TQQQ — Booked as assumed: 2026-12-07 (1 fill).\nLeft for you to book on the run page: 2026-12-03, 2026-12-04.'])
    const ko = await flaggedDays('ko')
    await ko.press(A_DAY)
    expect(ko.texts()).toEqual(['Tq  TQQQ — 가정대로 기록했습니다: 2026-12-07 (체결 1건).\n런 페이지에서 직접 기록하도록 남겨 둔 날: 2026-12-03, 2026-12-04.'])
  })

  test('nothing settled but a flagged day left: both are said and nothing is written', async () => {
    const s = await flaggedDays()
    const before = s.stored()
    await s.press(FRI)
    expect(s.stored()).toEqual(before)
    expect(s.texts()).toEqual([`${nothing(FRI)}\nLeft for you to book on the run page: 2026-12-03, 2026-12-04.`])
  })

  test('an unknown run and a run of another strategy answer that nothing is there to book', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    const mr = await s.f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TQQQ', name: 'mr', poolCents: 1_000_000, costPpm: 30, initialRunState: emptyState(10) })
    const before = s.stored()
    expect(await logged(async () => {
      await s.pressData(`ib:f:${s.runId + 1}:${A_NEXT}`)
      await s.pressData(`ib:f:${mr}:${A_NEXT}`)
    })).toEqual([])
    expect(s.stored()).toEqual(before)
    expect(s.texts()).toEqual([GONE, GONE])
    const ko = await fillsSetup({ lang: 'ko' })
    await ko.pressData(`ib:f:${ko.runId + 1}:${A_NEXT}`)
    expect(ko.texts()).toEqual(['가정대로 기록할 것이 더 이상 없습니다.'])
  })

  test.each([
    'ib:f:200001:2026-13-40', 'ib:f:200001:2026-02-30', 'ib:f:200001', `ib:f:200001:${A_NEXT}:x`, `ib:f:abc:${A_NEXT}`, `ib:f::${A_NEXT}`, `ib:f:200001:${A_NEXT}\n`,
    `ib:f:99999999999999999999:${A_NEXT}`, `ib:f:0:${A_NEXT}`, 'ib:f:',
  ])('%j answers ib-settle-failed and reads nothing', async (data) => {
    const s = await fillsSetup()
    await threeDays(s)
    expect(s.runId).toBe(200001)
    let reads = 0
    const get = s.f.repos.ibRunRepo.get
    s.f.repos.ibRunRepo.get = async (id) => { reads++; return get(id) }
    const before = s.stored()
    expect(await logged(() => s.pressData(data))).toEqual([])
    expect(reads).toBe(0)
    expect(s.stored()).toEqual(before)
    expect(s.texts()).toEqual([FAILED])
  })

  test.each([
    ['en', 'Tq  TQQQ — These days can only be booked together with the later assumed days. Use "Filled as assumed" under the newest orders message, or settle on the run page.'],
    ['ko', 'Tq  TQQQ — 이 날들은 그 뒤의 체결 여부를 가정하고 있는 날들과 함께여야만 기록할 수 있습니다. 가장 최근 주문 메시지 아래의 "가정대로 체결"을 누르거나 런 페이지에서 확정하세요.'],
  ] as const)('days that can only be settled with later ones are refused in words (%s)', async (lang, text) => {
    // With the Friday booked alone the booked entries would be 100 - 75 - 28: the sell of 12-08 rests on the buy still assumed for 12-07.
    const s = await fillsSetup({ lang })
    await s.hold(100)
    await s.sent(FRI, sellAtClose(75))
    await s.close(FRI, 312_000n)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_DAY, 310_200n)
    await s.fill('sell', 28, 320_000n, A_NEXT, 'quarter')
    await s.ref(WED, 320_000n)
    const before = s.stored()
    expect(await logged(() => s.press(FRI))).toEqual([])
    expect(s.stored()).toEqual(before)
    expect(s.texts()).toEqual([text])
  })

  test.each([
    ['en', 'Tq  TQQQ — Not booked. Some days could not be assumed, and booking the others first would change the figures. Book those days on the run page first.'],
    ['ko', 'Tq  TQQQ — 기록하지 않았습니다. 가정하지 못한 날이 있어, 다른 날을 먼저 기록하면 수치가 달라집니다. 런 페이지에서 그 날들을 먼저 기록하세요.'],
  ] as const)('a press that would change what a flagged day counts for is refused in words (%s)', async (lang, text) => {
    // The sells of 12-02 and 12-03 are misfits; with the Friday's buy booked and 12-08 still assumed, the sell of 12-02 would count.
    const s = await fillsSetup({ lang })
    await s.hold(100)
    await s.sent('2026-12-02', sellAtClose(60))
    await s.close('2026-12-02', 312_000n)
    await s.sent('2026-12-03', sellAtClose(35))
    await s.close('2026-12-03', 312_000n)
    await s.sent(FRI, [order('buy', 'loc', 'main', 314_000n, 20)])
    await s.close(FRI, 310_200n)
    await s.fill('sell', 50, 311_000n, A_DAY, 'quarter')
    await s.sent(A_NEXT, sellAtClose(40))
    await s.close(A_NEXT, 312_000n)
    await s.ref(WED, 312_000n)
    const before = s.stored()
    expect(await logged(() => s.press(FRI))).toEqual([])
    expect(s.stored()).toEqual(before)
    expect(s.texts()).toEqual([text])
  })

  test('any other failure answers ib-settle-failed and is logged', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    const before = s.stored()
    s.f.repos.ibSettledDayRepo.settle = async () => { throw new Error('db down') }
    expect(await logged(() => s.press(A_NEXT))).toEqual([['ib action failed:', { runId: s.runId, through: A_NEXT }, 'Error: db down']])
    s.f.repos.ibSettledDayRepo.settle = async () => { throw new DomainError('ib-negative-shares') }
    expect(await logged(() => s.press(A_NEXT))).toEqual([['ib action failed:', { runId: s.runId, through: A_NEXT }, 'ib-negative-shares']])
    s.f.repos.ibRunRepo.get = async () => { throw new Error('run down') }
    expect(await logged(() => s.press(A_NEXT))).toEqual([['ib action failed:', { runId: s.runId, through: A_NEXT }, 'Error: run down']])
    expect(s.stored()).toEqual(before)
    expect(s.texts()).toEqual([FAILED, FAILED, FAILED])
  })

  test('data that is not shaped like a fills press keeps the general answer', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    await s.pressData(`ib:F:${s.runId}:${A_NEXT}`)
    expect(s.texts()).toEqual(['That did not work. Answer on the run page.'])
  })

  test('a clock that cannot be read answers ib-settle-failed, is logged, and stores nothing', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    const before = s.stored()
    const actions = makeIbActions({ ...s.deps, now: () => { throw new Error('clock down') } })
    expect(await logged(() => actions.onIbAction('c1', `ib:f:${s.runId}:${A_NEXT}`))).toEqual([['ib action failed:', { runId: s.runId, through: A_NEXT }, 'Error: clock down']])
    expect(s.stored()).toEqual(before)
    expect(s.texts()).toEqual([FAILED])
  })

  test('a reply that cannot be sent is thrown to the bot: no second line, and no orders', async () => {
    const s = await fillsSetup()
    await threeDays(s)
    // Wednesday's orders are final and were never sent: after a reply that went out they would be sent now.
    await s.ref(WED, 320_000n)
    const tried: string[] = []
    const actions = makeIbActions({ ...s.deps, send: async (_chatId, text) => { tried.push(text); throw new Error('telegram down') } })
    await expect(actions.onIbAction('c1', `ib:f:${s.runId}:${A_NEXT}`)).rejects.toThrow('telegram down')
    expect(s.f.ib.fills).toHaveLength(4)
    expect(tried).toEqual([BOOKED_EN])
    expect(s.logRows().filter(([, day]) => day === WED)).toEqual([])
    expect(s.f.notifications).toEqual([])
  })
})
