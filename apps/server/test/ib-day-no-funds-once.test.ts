import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, ibDaySetup, ibFill, silence } from './ib-day-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const NEXT = '2026-12-09'
const NO_FUNDS = (date: string) => t('ib-skipped-no-funds', 'en', { name: 'Tq', ticker: 'TQQQ', date })
const dayTwo = (s: Setup) => ({ ...s.deps, today: () => NEXT })

/** Cycle 1 from 12-02 bought 1 share at 1,999.99 and sold it for next to nothing on 12-03: nothing is left to fund a cycle. */
async function noFunds() {
  const s = await ibDaySetup()
  s.f.ib.cycles[0]!.startDate = '2026-12-02'
  await ibFill(s.f, s.runId, 'buy', 1, 19_999_900n, '2026-12-03')
  await ibFill(s.f, s.runId, 'sell', 1, 1n, '2026-12-03')
  return s
}

describe('no-funds is told once per cycle end', () => {
  test('the second trading day writes its skipped row and sends nothing', async () => {
    const restore = silence()
    try {
      const s = await noFunds()
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent).toEqual([NO_FUNDS(IB_TODAY)])
      expect(await runIbMorning(dayTwo(s), { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent).toEqual([NO_FUNDS(IB_TODAY)])
      expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['skipped', IB_TODAY], ['skipped', NEXT]])
      expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ blocked: 'no-funds', cycleSeq: 1 })
    } finally {
      restore()
    }
  })

  test('a third day, and a retry pass of the day, send nothing either', async () => {
    const restore = silence()
    try {
      const s = await noFunds()
      await runIbMorning(s.deps, { kind: 'early' })
      await runIbMorning(dayTwo(s), { kind: 'early' })
      expect(await runIbMorning(dayTwo(s), { kind: 'retry' })).toBe('idle')
      expect(await runIbMorning({ ...s.deps, today: () => '2026-12-10' }, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a later cycle that ends with no funds is told again', async () => {
    const restore = silence()
    try {
      const s = await noFunds()
      await runIbMorning(s.deps, { kind: 'early' })
      // The first cycle's old row says cycle 1; a skipped row of another cycle does not count.
      s.f.ib.cycles.push({ ...s.f.ib.cycles[0]!, id: 99, seq: 2, startDate: '2026-12-04', openFillId: 2 })
      await ibFill(s.f, s.runId, 'buy', 1, 19_999_900n, '2026-12-07')
      await ibFill(s.f, s.runId, 'sell', 1, 1n, '2026-12-07')
      expect(await runIbMorning(dayTwo(s), { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent).toEqual([NO_FUNDS(IB_TODAY), NO_FUNDS(NEXT)])
    } finally {
      restore()
    }
  })
})
