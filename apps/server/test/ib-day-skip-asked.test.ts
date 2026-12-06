import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { skippedDay } from '../src/pipeline/ib-day-skip'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const stateOf = (s: Setup) => JSON.parse(s.f.ib.logs.find((l) => l.kind === 'skipped')!.stateJson)

describe('skippedDay asked as split-pending', () => {
  test('a plan blocked unsettled keeps its own reason: the waiting message, no day hold', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup()
      s.f.ib.cycles[0]!.startDate = '2026-12-02'
      await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
      await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])

      expect(await skippedDay(s.deps, s.runId, IB_TODAY, 'split-pending')).toBe('skipped')
      expect(stateOf(s)).toMatchObject({ blocked: 'unsettled' })
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).not.toContain(t('ib-skipped-split-pending', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY }))
      expect(s.sent[0]).toContain('the cycle looks finished')
      expect(s.sent[0]).not.toContain('price history')
    } finally {
      restore()
    }
  })

  test('a plan blocked no-funds keeps its own reason: its message, no day hold', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup()
      s.f.ib.cycles[0]!.startDate = '2026-12-02'
      await ibFill(s.f, s.runId, 'buy', 1, 19_999_900n, '2026-12-03')
      await ibFill(s.f, s.runId, 'sell', 1, 1n, '2026-12-03')

      expect(await skippedDay(s.deps, s.runId, IB_TODAY, 'split-pending')).toBe('skipped')
      expect(stateOf(s)).toMatchObject({ blocked: 'no-funds' })
      expect(s.f.ib.holds).toEqual([])
      expect(s.sent).toEqual([t('ib-skipped-no-funds', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })])
    } finally {
      restore()
    }
  })
})
