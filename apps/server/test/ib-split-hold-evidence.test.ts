import { describe, test, expect } from 'bun:test'
import type { IbHoldEvidence, IbSplitTrigger } from '../src/domain/ib/repo-types'
import { coversHold, holdSplitOn } from '../src/domain/ib/split-hold-rule'
import { runIbMorning } from '../src/pipeline/ib-day'
import { detail, heldRun, withPosition } from './ib-corrections-fixture'
import { IB_TODAY, ibDaySetup, seedCloses, silence } from './ib-day-fixture'
import { seedClose } from './ib-http-fixture'

/** The run of `withPosition` (a clock of Tuesday 2026-12-08, the day the hold starts) paused for a split with the evidence given. */
async function heldWith(evidence: IbHoldEvidence) {
  const { s, id } = await withPosition()
  await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: '2026-12-08', toDate: null, reason: 'split-suspected', ...evidence })
  return { s, id }
}

describe('the 04:30 split check stores what it saw', () => {
  test('the 04:30 split check stores the evidence: closes with both prices, missing with none', async () => {
    const closes = await ibDaySetup()
    await seedCloses(closes.f, 'TQQQ', [['2026-12-04', 100_000n], ['2026-12-07', 50_000n]])
    await runIbMorning(closes.deps, { kind: 'early' })
    expect(closes.f.ib.holds).toMatchObject([{ fromDate: IB_TODAY, toDate: null, splitTrigger: 'closes', priceBefore: 100_000n, priceAfter: 50_000n }])

    const restore = silence()
    try {
      const missing = await ibDaySetup({}, { close: 'throw' })
      await seedCloses(missing.f, 'TQQQ', [['2026-12-03', 100_000n]])
      await runIbMorning(missing.deps, { kind: 'retry' })
      expect(missing.f.ib.holds).toMatchObject([{ fromDate: IB_TODAY, toDate: null, splitTrigger: 'missing', priceBefore: null, priceAfter: null }])
    } finally {
      restore()
    }
  })
})

describe('the detail words a hold from its row', () => {
  test('the detail words a hold from its row: a closes hold keeps its prices after the closes stored now change', async () => {
    const { s, id } = await heldWith({ splitTrigger: 'closes', priceBefore: 100_000n, priceAfter: 50_000n })
    await seedClose(s, 'TQQQ', '2026-12-04', 100_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 50_000n)
    const before = (await detail(s, id)).splitHold
    expect(before).toEqual({
      prevDate: '2026-12-04', prevClose: '100000', lastDate: '2026-12-07', lastClose: '50000', suggested: { ratioNum: 2, ratioDen: 1 }, trigger: 'closes', splitOn: '2026-12-07',
    })
    await seedClose(s, 'TQQQ', '2026-12-04', 400_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 390_000n)
    expect((await detail(s, id)).splitHold).toEqual(before)
  })

  test('a missing hold reads no prices and no suggestion, whatever is stored now', async () => {
    const { s, id } = await heldWith({ splitTrigger: 'missing', priceBefore: null, priceAfter: null })
    await seedClose(s, 'TQQQ', '2026-12-04', 100_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 50_000n)
    expect((await detail(s, id)).splitHold).toEqual({
      prevDate: '2026-12-04', prevClose: null, lastDate: '2026-12-07', lastClose: null, suggested: null, trigger: 'missing', splitOn: '2026-12-07',
    })
  })

  test('a premarket hold reads prevDate the last close day, lastDate and splitOn the hold day, and suggests the band', async () => {
    const { s, id } = await heldWith({ splitTrigger: 'premarket', priceBefore: 1_000_000n, priceAfter: 505_000n })
    expect((await detail(s, id)).splitHold).toEqual({
      prevDate: '2026-12-07', prevClose: '1000000', lastDate: '2026-12-08', lastClose: '505000', suggested: { ratioNum: 2, ratioDen: 1 }, trigger: 'premarket', splitOn: '2026-12-08',
    })
  })

  test('a hold from before the migration (no trigger) reads the closes stored now', async () => {
    const { s, id } = await heldRun()
    await seedClose(s, 'TQQQ', '2026-12-04', 2_000_000n)
    expect((await detail(s, id)).splitHold).toEqual({
      prevDate: '2026-12-04', prevClose: '2000000', lastDate: '2026-12-07', lastClose: '1000000', suggested: { ratioNum: 2, ratioDen: 1 }, trigger: null, splitOn: '2026-12-07',
    })
    await seedClose(s, 'TQQQ', '2026-12-07', 500_000n)
    expect((await detail(s, id)).splitHold).toMatchObject({ lastClose: '500000', suggested: { ratioNum: 4, ratioDen: 1 } })
  })
})

describe('which answers cover a hold', () => {
  test.each<[IbSplitTrigger | null, string, boolean]>([
    ['closes', '2026-12-07', true], ['closes', '2026-12-04', false], ['premarket', '2026-12-08', true], ['premarket', '2026-12-07', false], [null, '2026-12-07', true],
  ])('coversHold %s on %s → %s (hold from 2026-12-08)', (splitTrigger, day, covers) => {
    expect(coversHold({ fromDate: '2026-12-08', splitTrigger }, day)).toBe(covers)
  })

  test('the day a split would take effect: the hold\'s own day for premarket, else the day before', () => {
    expect(holdSplitOn({ fromDate: '2026-12-08', splitTrigger: 'premarket' })).toBe('2026-12-08')
    for (const splitTrigger of ['closes', 'missing', null] as const) expect(holdSplitOn({ fromDate: '2026-12-08', splitTrigger })).toBe('2026-12-07')
  })
})
