import { describe, test, expect } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { addIbCorrection } from '../src/domain/ib/corrections'
import { ensureCycle } from '../src/domain/ib/cycles'
import type { DayDeps } from '../src/pipeline/day'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const UNSETTLED = `Tq  TQQQ — No orders yet today (${IB_TODAY}): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle; its orders then go out.`

const snapshotWithoutRefs = (s: Awaited<ReturnType<typeof ibDaySetup>>) =>
  JSON.stringify([s.f.ib.logs, s.f.ib.holds, s.f.ib.cycles, s.f.ib.runs, s.sent, s.f.notifications], (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

describe('the IB 04:30 job: retries', () => {
  test('the first pass with no last close skips and holds the day; a later pass sends and lifts the hold', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
      expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(t('ib-skipped-retry', 'en', { until: '15:00' }))
      expect(s.sent[0]).toContain(t('ib-skipped-held', 'en'))
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
      expect(s.preCalls).toEqual([['TQQQ', IB_TODAY]])

      s.deps.fetchLastClose = async () => ({ date: IB_PREV, close: 100_000n })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('pre-market')
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('last: a failing fetch writes a no-data hold for today only, a skipped row and one no-orders message', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n]])
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'no-close', cycleSeq: 1 })
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain('No orders')
      expect(s.sent[0]).toContain(IB_TODAY)
      expect(s.sent[0]).not.toContain('Buy ')
      expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: s.sent[0] })
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' }])
      expect(s.preCalls).toEqual([['TQQQ', IB_TODAY]])
      expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'active', holdReason: null })
    } finally {
      restore()
    }
  })

  test('last: a second retry pass the same morning writes and sends nothing more and counts the run waiting', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await runIbMorning(s.deps, { kind: 'retry' })
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 })
      expect(s.f.ib.logs).toHaveLength(1)
      expect(s.f.ib.holds).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('Review Focus 3: the skipped day is not counted by the next trading day\'s replay', async () => {
    const restore = silence()
    try {
      // 19 shares at 105.00 put the run into reverse mode on 2026-12-08 (T 19.95 of 20).
      const withFill = async (close: 'throw' | undefined) => {
        const s = await ibDaySetup({}, { close })
        await ibFill(s.f, s.runId, 'buy', 19, 1_050_000n, IB_PREV)
        return s
      }
      const dayOf = async (s: Awaited<ReturnType<typeof ibDaySetup>>) => {
        const run = (await s.f.repos.ibRunRepo.get(s.runId))!
        return (await ensureCycle(run, s.f.repos, '2026-12-09')).morning
      }
      const control = await dayOf(await withFill(undefined))
      expect(control).toMatchObject({ mode: 'reverse', reverseDay: 2, reverseEnteredOn: IB_TODAY })

      const s = await withFill('throw')
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(await dayOf(s)).toMatchObject({ mode: 'reverse', reverseDay: 1, reverseEnteredOn: '2026-12-09' })
    } finally {
      restore()
    }
  })
})

describe('the IB 04:30 job: a cycle that ended on an earlier morning', () => {
  test('without funds for the next one: one skipped row dated today and one message, however many passes', async () => {
    // Bought at 1999.99 and sold at 0.0001 on 2026-12-03: the cycle ended on the morning of 12-04 with one cent left.
    const s = await ibDaySetup()
    s.f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(s.f, s.runId, 'buy', 1, 19_999_900n, '2026-12-03')
    await ibFill(s.f, s.runId, 'sell', 1, 1n, '2026-12-03')
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle') // a run skipped no-funds is served
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'no-funds', kind: 'cycle-ended', cycleSeq: 1 })
    expect(s.f.ib.holds).toEqual([])
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).toContain('not enough cash')
  })
})

describe('the IB 04:30 job: a run waiting to be settled', () => {
  // Cycle 1 from 2026-12-02: 10 shares bought, a 2-for-1 split recorded for 12-03 and not answered, 20 shares sold on 12-04.
  async function waitingRun() {
    const s = await ibDaySetup()
    s.f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [])
    await ibFill(s.f, s.runId, 'sell', 20, 600_000n, '2026-12-04')
    return s
  }

  test('a waiting run is skipped at the first pass with the waiting message and no hold; later passes count it waiting; once answered a later pass sends', async () => {
    const restore = silence()
    try {
      const s = await waitingRun()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
      expect(s.f.ib.holds).toEqual([])
      expect(s.f.ib.cycles).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(t('ib-skipped-retry', 'en', { until: '15:00' }))
      expect(s.sent[0]).not.toContain(t('ib-skipped-held', 'en'))
      expect(s.f.notifications).toHaveLength(1)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 })
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 })
      expect(s.f.ib.logs).toHaveLength(1)
      expect(s.sent).toHaveLength(1)

      const run = (await s.f.repos.ibRunRepo.get(s.runId))!
      await addIbCorrection(run, { kind: 'split', effectiveOn: '2026-12-03' }, { repos: s.f.repos, now: nyNow(IB_TODAY, '04:45') }, { acceptCycleEnd: true })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(s.f.ib.logs.map((l) => [l.kind, JSON.parse(l.stateJson).cycleSeq])).toEqual([['skipped', 1], ['morning', 2]])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('Buy ')
    } finally {
      restore()
    }
  })

  test('the first pass skips it with the unsettled message and no hold', async () => {
    const restore = silence()
    try {
      const s = await waitingRun()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY]])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended', cycleSeq: 1 })
      expect(s.f.ib.holds).toEqual([])
      expect(s.f.ib.cycles).toHaveLength(1)
      // The message explains the split the run waits on and carries its button.
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]!.split('\n')).toEqual([
        `${UNSETTLED} The app keeps trying until 15:00 New York.`,
        'The provider reports a 2-for-1 split on 2026-12-03. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.',
        'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.',
      ])
      expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [[{ text: 'Split as assumed', callback_data: `ib:s:${s.runId}:2026-12-03` }]] } }])
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: s.sent[0] })
      expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'active', holdReason: null })

      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 })
      expect(s.f.ib.logs).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('paused while waiting: one paused row dated today, however many passes', async () => {
    const s = await waitingRun()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 1, skipped: 0, waiting: 0, failed: 0 })
    expect(await runIbMorning(s.deps, { kind: 'retry' })).toBe('idle')
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['paused', IB_TODAY]])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ blocked: 'paused', kind: 'cycle-ended', cycleSeq: 1 })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(s.sent).toEqual([])
  })
})

describe('the IB 04:30 job: a run waiting on an assumed sell-out', () => {
  // Cycle 1 from 2026-12-02 holds 10 shares. The orders sent on 12-07 sell them at that day's close, and nothing is booked for the day.
  async function assumedSoldOut(over: Partial<DayDeps> = {}) {
    const s = await ibDaySetup(over)
    s.f.ib.cycles[0]!.startDate = '2026-12-02'
    await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
    await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
    await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])
    return s
  }
  const rows = (s: Awaited<ReturnType<typeof ibDaySetup>>) => s.f.ib.logs.map((l) => [l.kind, l.tradeDate, JSON.parse(l.stateJson).cycleSeq])
  const SENT_BEFORE = ['morning', IB_PREV, 1]

  test('it is skipped at the first pass with the waiting message; once the fills are booked a later pass sends the next cycle\'s orders', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(rows(s)).toEqual([SENT_BEFORE, ['skipped', IB_TODAY, 1]])
      expect(s.f.ib.holds).toEqual([])
      expect(s.f.ib.cycles).toHaveLength(1)
      expect(s.sent).toHaveLength(1)
      expect(s.f.notifications).toHaveLength(1)

      await ibFill(s.f, s.runId, 'sell', 10, 1_100_000n, IB_PREV)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(rows(s)).toEqual([SENT_BEFORE, ['skipped', IB_TODAY, 1], ['morning', IB_TODAY, 2]])
      expect(s.f.ib.cycles).toHaveLength(2)
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('Buy ')
    } finally {
      restore()
    }
  })

  test('the first pass skips it with the unsettled message, no orders and no hold', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(rows(s)).toEqual([SENT_BEFORE, ['skipped', IB_TODAY, 1]])
      expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended', cycleSeq: 1 })
      expect(JSON.parse(s.f.ib.logs[1]!.ordersJson)).toEqual([])
      expect(s.f.ib.holds).toEqual([])
      expect(s.f.ib.cycles).toHaveLength(1)
      // The message lists the assumed day the run waits on and carries the "Filled as assumed" button.
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]!.split('\n')).toEqual([
        `${UNSETTLED} The app keeps trying until 15:00 New York.`,
        '2026-12-07: the fills are not booked. Assumed from the close $110.00:',
        '  filled      Sell LOC 10 @ $105.00 (quarter sell) → 10 @ $110.00',
        'Settle this with the button, on the run page, or by booking the fills.',
      ])
      expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [[{ text: 'Filled as assumed', callback_data: `ib:f:${s.runId}:${IB_PREV}` }]] } }])
      expect(s.f.notifications).toHaveLength(1)
      expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: s.sent[0] })
      expect((await s.f.repos.ibRunRepo.get(s.runId))).toMatchObject({ status: 'active', holdReason: null })

      expect(await runIbMorning(s.deps, { kind: 'retry' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 })
      expect(s.f.ib.logs).toHaveLength(2)
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('the first pass says it in Korean too', async () => {
    const restore = silence()
    try {
      const s = await assumedSoldOut({ digestLang: 'ko' })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]!.split('\n')).toEqual([
        `Tq  TQQQ — 오늘(${IB_TODAY}) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 그 전에 체결 여부를 가정하고 있는 날이나 가정한 분할이 아직 확정되지 않았습니다. 런 페이지에서 확정하면 다음 사이클이 시작되고 그 주문이 나갑니다. 앱은 뉴욕 시간 15:00까지 계속 시도합니다.`,
        '2026-12-07: 체결이 기록되지 않았습니다. 종가 $110.00 기준으로 가정합니다:',
        '  체결  매도 LOC 10주 @ $105.00 (쿼터 매도) → 10주 @ $110.00',
        '버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요.',
      ])
      expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [[{ text: '가정대로 체결', callback_data: `ib:f:${s.runId}:${IB_PREV}` }]] } }])
      expect(s.f.ib.holds).toEqual([])
      expect(s.f.ib.cycles).toHaveLength(1)
    } finally {
      restore()
    }
  })
})
