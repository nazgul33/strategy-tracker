import { describe, expect, test } from 'bun:test'
import type { SplitEvent } from '@st/market-data'
import { t } from '@st/telegram/i18n'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, seedCloses, silence } from './ib-day-fixture'

const SPLIT: SplitEvent = { date: IB_TODAY, numerator: 2, denominator: 1 }
const SKIPPED_PENDING = t('ib-skipped-split-pending', 'en', { name: 'Tq', ticker: 'TQQQ', date: IB_TODAY })

describe('a close a run asks for itself', () => {
  test('a split its own request reports and the recorder cannot record is worded as a pending split, not as a missing close (#161.25)', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup()
      await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
      let calls = 0
      s.deps.fetchLastClose = async (tk) => {
        s.fetched.push(tk)
        if (++calls === 1) throw new Error('provider down') // the pass's own first request fails
        return { date: IB_PREV, close: 100_000n, splits: [SPLIT] }
      }
      s.deps.recordSplits = makeSplitRecorder({ cycleStarts: async () => [], fetchBars: async () => { throw new Error('bars down') }, repos: s.f.repos, today: s.deps.today })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(SKIPPED_PENDING)
      expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: s.runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' }])
    } finally {
      restore()
    }
  })

  test('two runs on one ticker with no close and a failing provider ask once more between them, not once each (#143.11)', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      await addIbRun(s.f, 'TQQQ', 'T2')
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 2, waiting: 0, failed: 0 })
      expect(s.fetched).toEqual(['TQQQ', 'TQQQ', 'TQQQ']) // the jump look, the pass-start request and the one ask for the run's close
    } finally {
      restore()
    }
  })

  test('a run spelled with spaces and lower case is asked as the normalized ticker, as the pass-start request is', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { ticker: ' tqqq', close: 'throw' })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.fetched).toEqual(['TQQQ', 'TQQQ', 'TQQQ']) // the jump look, the pass-start request and the one ask for the run's close
    } finally {
      restore()
    }
  })
})
