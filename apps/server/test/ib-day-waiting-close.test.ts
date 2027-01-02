import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const RETRY = t('ib-skipped-retry', 'en', { until: '15:00' })
const HEAD_CLOSE = t('ib-skipped-unsettled-close', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY, day: IB_PREV })
const HEAD_OPEN = t('ib-skipped-unsettled', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })

/** Cycle 1 holds 10 shares; the orders of 12-07 are sent and the owner booked the take-profit that sold them. No close of 12-07 is stored. */
async function closeNotStored(): Promise<Setup> {
  const s = await ibDaySetup({}, { close: 'throw' })
  s.f.ib.cycles[0]!.startDate = '2026-12-02'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await assumedKit(s.f, s.runId).sent(IB_PREV, [order('buy', 'loc', 'main', 950_000n, 2), order('sell', 'limit', 'take-profit', 1_050_000n, 10)])
  await s.f.repos.ibFillRepo.insert({ runId: s.runId, side: 'sell', shares: 10, price: 1_050_000n, fee: 0, filledOn: IB_PREV, source: 'manual', orderKind: 'take-profit', orderPrice: null })
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n]])
  return s
}

/** The same cycle with the orders of 12-07 selling the 10 shares at that day's close, which is stored: an assumed fill is open. */
async function openDay(): Promise<Setup> {
  const s = await ibDaySetup({}, { premarket: 1_101_000n })
  s.f.ib.cycles[0]!.startDate = '2026-12-02'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])
  return s
}

describe('the skip message of a plan waiting only for a close', () => {
  test('a plan waiting only for a close writes the unsettled skip with ib-skipped-unsettled-close and no hold', async () => {
    const restore = silence()
    try {
      const s = await closeNotStored()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toContainEqual(['skipped', IB_TODAY])
      const skipped = s.f.ib.logs.find((l) => l.kind === 'skipped')!
      expect(JSON.parse(skipped.stateJson)).toMatchObject({ blocked: 'unsettled', waitingClose: IB_PREV })
      expect(s.f.ib.holds).toEqual([])
      expect(await s.f.repos.ibHoldRepo.listForRun(s.runId)).toEqual([])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]!.split('\n')[0]).toBe(`${HEAD_CLOSE} ${RETRY}`)
      expect(s.f.notifications).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a plan waiting on an open day keeps ib-skipped-unsettled', async () => {
    const restore = silence()
    try {
      const s = await openDay()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      const skipped = s.f.ib.logs.find((l) => l.kind === 'skipped')!
      expect(JSON.parse(skipped.stateJson)).toMatchObject({ blocked: 'unsettled', waitingClose: null })
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent[0]!.split('\n')[0]).toBe(`${HEAD_OPEN} ${RETRY}`)
    } finally {
      restore()
    }
  })
})
