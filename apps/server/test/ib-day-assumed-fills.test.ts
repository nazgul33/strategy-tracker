import { describe, expect, test } from 'bun:test'
import { prevTradingDay } from '@st/calendar'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup } from './ib-day-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const BUY = order('buy', 'loc', 'main', 110_000n, 9)
const HEAD = `Tq  TQQQ — Infinite Buying orders for ${IB_TODAY} (cycle 1)`
const HOW = 'These orders build on this. Settle it with the button, on the run page, or by booking the fills.'
const SENT_ONE = { sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 }

type Setup = Awaited<ReturnType<typeof ibDaySetup>>
const linesOf = (s: Setup) => s.sent[0]!.split('\n')
const fillsButton = (runId: number, through: string) => [{ text: 'Filled as assumed', callback_data: `ib:f:${runId}:${through}` }]
const stateOf = (s: Setup) => JSON.parse(s.f.ib.logs.at(-1)!.stateJson)

/** A run on TQQQ since Monday, whose buy of 9 at $11.00 or less was sent on Monday; Monday closed at `close`. */
async function mondaySent(close = 105_000n, over: Parameters<typeof ibDaySetup>[0] = {}, opts: Parameters<typeof ibDaySetup>[1] = {}) {
  const s = await ibDaySetup(over, opts)
  const kit = assumedKit(s.f, s.runId)
  await kit.sent(IB_PREV, [BUY])
  await kit.close(IB_PREV, close)
  return { ...s, kit }
}

/** A run on TQQQ since Wednesday 2026-12-02 with nothing sent yet. */
async function sinceWednesday() {
  const s = await ibDaySetup({}, { runs: 0 })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
  return { ...s, runId, kit: assumedKit(s.f, runId) }
}

describe('the IB 04:30 job: the message explains the assumed days', () => {
  test('the morning\'s orders are computed on yesterday\'s assumed fill, and the message says so', async () => {
    const s = await mondaySent()
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(s.sent).toHaveLength(1)
    expect(linesOf(s).slice(0, 5)).toEqual([
      HEAD,
      '2026-12-07: the fills are not booked. Assumed from the close $10.50:',
      '  filled      Buy LOC 9 @ $11.00 (main row) → 9 @ $10.50',
      HOW,
      'Mode: first half',
    ])
    expect(s.sent[0]).toContain('Cash: $1905.50  Shares: 9  Average price: $10.50')

    // The same run with that fill booked: Monday is settled, and the rest of the message and the orders are the same.
    const booked = await mondaySent()
    await booked.kit.fill('buy', 9, 105_000n, IB_PREV)
    expect(await runIbMorning(booked.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(booked)).toEqual([HEAD, ...linesOf(s).slice(4)])
    expect(JSON.parse(s.f.ib.logs.at(-1)!.ordersJson)).toEqual(JSON.parse(booked.f.ib.logs.at(-1)!.ordersJson))
    expect(JSON.parse(s.f.ib.logs.at(-1)!.ordersJson).length).toBeGreaterThan(0)
    expect(booked.sentExtras).toEqual([undefined])
  })

  test('the message says it in Korean', async () => {
    const s = await mondaySent(105_000n, { digestLang: 'ko' })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(s).slice(1, 5)).toEqual([
      '2026-12-07: 체결이 기록되지 않았습니다. 종가 $10.50 기준으로 가정합니다:',
      '  체결  매수 LOC 9주 @ $11.00 (메인 행) → 9주 @ $10.50',
      '이 주문은 이것을 바탕으로 계산했습니다. 버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요.',
      '모드: 전반전',
    ])
    expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [[{ text: '가정대로 체결', callback_data: `ib:f:${s.runId}:${IB_PREV}` }]] } }])
  })

  test('the message carries the Filled as assumed button for the newest unflagged day', async () => {
    // Thursday's buy is assumed filled; Monday's sent orders cannot be read.
    const s = await sinceWednesday()
    await s.kit.sent(THU, [BUY])
    await s.kit.close(THU, 105_000n)
    await s.kit.sent(IB_PREV, '{not json')
    await s.kit.close(IB_PREV, 100_000n)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(s).slice(1, 6)).toEqual([
      '2026-12-03: the fills are not booked. Assumed from the close $10.50:',
      '  filled      Buy LOC 9 @ $11.00 (main row) → 9 @ $10.50',
      '2026-12-07: that day\'s sent orders cannot be read. Nothing is assumed; book that day\'s fills on the run page.',
      HOW,
      'Mode: first half',
    ])
    expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [fillsButton(s.runId, THU)] } }])
  })

  test('yesterday with nothing assumed filled is said too, and the button settles it', async () => {
    const s = await mondaySent(120_000n)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(s).slice(1, 4)).toEqual([
      '2026-12-07: the fills are not booked. At the close $12.00 no order is assumed filled.',
      HOW,
      'Mode: first buy',
    ])
    expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [fillsButton(s.runId, IB_PREV)] } }])
  })

  test('only a flagged day: its line, the closing line without the button, and no button', async () => {
    const s = await ibDaySetup()
    const kit = assumedKit(s.f, s.runId)
    await kit.sent(IB_PREV, '{not json')
    await kit.close(IB_PREV, 100_000n)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(s).slice(1, 4)).toEqual([
      '2026-12-07: that day\'s sent orders cannot be read. Nothing is assumed; book that day\'s fills on the run page.',
      'These orders build on this. Settle it on the run page, or by booking the fills.',
      'Mode: first buy',
    ])
    expect(s.sentExtras).toEqual([undefined])
  })

  test('a morning with nothing assumed has no block and no button', async () => {
    const s = await ibDaySetup()
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(s).slice(0, 2)).toEqual([HEAD, 'Mode: first buy'])
    expect(s.sent[0]).not.toContain('not booked')
    expect(s.sent[0]).not.toContain('These orders build on this.')
    expect(s.sentExtras).toEqual([undefined])
  })

  test('the log row keeps the assumed days, and the notice the whole message', async () => {
    const s = await mondaySent()
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(s.f.ib.logs.at(-1)).toMatchObject({ tradeDate: IB_TODAY, kind: 'morning' })
    expect(stateOf(s).assumedDays).toEqual([{
      date: IB_PREV, close: '105000', high: null, flag: null, open: true,
      rows: [{ side: 'buy', type: 'loc', kind: 'main', price: '110000', shares: 9, remarks: [], outcome: 'filled', fillPrice: '105000', feeCents: 0, place: 'close', seen: null, highReached: false }],
    }])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: s.sent[0] })
  })

  test('an older open day is listed before yesterday', async () => {
    const s = await sinceWednesday()
    await s.kit.sent(FRI, [BUY])
    await s.kit.close(FRI, 105_000n)
    await s.kit.sent(IB_PREV, [order('buy', 'loc', 'average', 105_000n, 8)])
    await s.kit.close(IB_PREV, 104_000n, 106_000n)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(s).slice(1, 7)).toEqual([
      '2026-12-04: the fills are not booked. Assumed from the close $10.50:',
      '  filled      Buy LOC 9 @ $11.00 (main row) → 9 @ $10.50',
      '2026-12-07: the fills are not booked. Assumed from the close $10.40:',
      '  filled      Buy LOC 8 @ $10.50 (average row) → 8 @ $10.40',
      HOW,
      'Mode: first half',
    ])
    expect(linesOf(s).filter((l) => l === HOW)).toHaveLength(1)
    expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [fillsButton(s.runId, IB_PREV)] } }])
    expect(stateOf(s).assumedDays.map((d: { date: string }) => d.date)).toEqual([FRI, IB_PREV])
  })

  test('an assumed split and an assumed day: both are explained, the split row first and the fills row last', async () => {
    // Monday's close is stored on the new basis ($5.25); on Monday itself the share traded at twice that.
    const s = await mondaySent(52_500n, {}, { premarket: 52_500n })
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(linesOf(s).slice(1, 7)).toEqual([
      'The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 18 shares at $5.25, was 9 at $10.50.',
      'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.',
      '2026-12-07: the fills are not booked. Assumed from the close $10.50:',
      '  filled      Buy LOC 9 @ $11.00 (main row) → 9 @ $10.50',
      HOW,
      'Mode: first half',
    ])
    expect(s.sentExtras).toEqual([{
      reply_markup: { inline_keyboard: [[{ text: 'Split as assumed', callback_data: `ib:s:${s.runId}:${IB_TODAY}` }], fillsButton(s.runId, IB_PREV)] },
    }])
  })
})

describe('the IB 04:30 job: a message longer than one Telegram message', () => {
  test('no assumed day is cut across two messages, and the keyboard goes with the last one', async () => {
    // Five days, each with a buy of 1 the close filled and twenty take-profit sells the high did not reach: about 2,900 characters a day.
    const days: string[] = []
    for (let d = IB_PREV; days.length < 5; d = prevTradingDay(d)) days.unshift(d)
    const s = await ibDaySetup({}, { runs: 0 })
    const runId = await addIbRun(s.f, 'TQQQ', 'Tq', days[0]!)
    const kit = assumedKit(s.f, runId)
    const sells = Array.from({ length: 20 }, () => order('sell', 'limit', 'take-profit', 200_000n, 1))
    for (const day of days) {
      await kit.sent(day, [order('buy', 'loc', 'main', 110_000n, 1), ...sells])
      await kit.close(day, 105_000n, 106_000n)
    }
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(s.sent.length).toBeGreaterThan(2)
    for (const part of s.sent) {
      expect(part.length).toBeLessThanOrEqual(4000)
      expect(part.startsWith('  ')).toBe(false)
      const lines = part.split('\n')
      const dayLines = lines.filter((l) => l.endsWith('Assumed from the close $10.50:')).length
      expect(lines.filter((l) => l.startsWith('  filled      Buy LOC 1 @ $11.00')).length).toBe(dayLines)
      expect(lines.filter((l) => l.startsWith('  uncertain   Sell limit 1 @ $20.00')).length).toBe(20 * dayLines)
    }
    expect(s.sent.join('\n').split('\n').filter((l) => l.endsWith('Assumed from the close $10.50:')).map((l) => l.slice(0, 10))).toEqual(days)
    expect(s.sentExtras).toEqual([...s.sent.slice(1).map(() => undefined), { reply_markup: { inline_keyboard: [fillsButton(runId, IB_PREV)] } }])
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.notifications[0]!.text).toBe(s.sent.join('\n'))
  })
})

describe('the IB 04:30 job: a run that was sent today', () => {
  test('a run whose orders were resent this morning is not sent again by a later pass', async () => {
    const s = await ibDaySetup()
    await assumedKit(s.f, s.runId).sent(IB_TODAY, [BUY], { kind: 'resend' })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle')
    expect(s.sent).toEqual([])
    expect(s.f.notifications).toEqual([])
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['resend', IB_TODAY]])
    expect(s.f.ib.holds).toEqual([])
  })

  test('a resend row of an earlier day does not stop today\'s pass', async () => {
    const s = await ibDaySetup()
    await assumedKit(s.f, s.runId).sent(IB_PREV, [BUY], { kind: 'resend' })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain(HEAD)
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['resend', IB_PREV], ['morning', IB_TODAY]])
  })

  test('a provisional row for today does not stop the pass', async () => {
    const s = await ibDaySetup()
    await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'provisional', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(s.sent).toHaveLength(1)
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['provisional', 'morning'])
  })
})
