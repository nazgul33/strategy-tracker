import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { testJumpNow } from '../src/wire/split-jump'
import { pauseDepsOf } from '../src/domain/split-pause-types'
import { addIbRun, ibDaySetup, seedCloses, silence } from './ib-day-fixture'

describe('the pass asks the provider about each normalized ticker of the active and paused runs', () => {
  test('a paused run alone on its ticker is asked about (#247.1)', async () => {
    const s = await ibDaySetup()
    await seedCloses(s.f, 'TQQQ', [['2026-12-07', 100_000n]])
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', 'split-suspected')
    await runIbMorning(s.deps, { kind: 'early' })
    expect(s.fetched).toEqual(['TQQQ', 'TQQQ']) // the jump look's request and the split check's
  })

  test('two runs on one ticker spelled differently cause one request, made with the normalized ticker (#225.14)', async () => {
    const s = await ibDaySetup({}, { ticker: ' tqqq' })
    await addIbRun(s.f, 'TQQQ', 'Tq2')
    await seedCloses(s.f, 'TQQQ', [['2026-12-07', 100_000n]])
    await runIbMorning(s.deps, { kind: 'early' })
    expect(s.fetched).toEqual(['TQQQ', 'TQQQ']) // the jump look's request and the split check's
  })

  test('a run whose ticker is spelled in lower case waits for a split that could not be recorded (#225.14)', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { ticker: 'tqqq', splits: [{ date: '2026-12-08', numerator: 2, denominator: 1 }] })
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n], ['2026-12-07', 100_000n]])
      s.deps.recordSplits = async () => ({ pending: 1 }) as never
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).not.toContain('Buy ')
    } finally {
      restore()
    }
  })

  test('the jump look skips a ticker whose normalized form is pending, however the run spells it (#225.14)', async () => {
    const s = await ibDaySetup({}, { ticker: 'tqqq' })
    await s.f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: '2026-12-09', numerator: 2, denominator: 1, quiet: false }])
    await testJumpNow(pauseDepsOf(s.deps), 'tqqq')
    expect(s.preCalls).toEqual([])
    s.f.repos.priceSplitPendingRepo.list = async () => []
    await testJumpNow(pauseDepsOf(s.deps), 'tqqq')
    expect(s.preCalls).toHaveLength(1)
  })
})
