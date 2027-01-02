import { describe, test, expect } from 'bun:test'
import type { IbHoldEvidence } from '../src/domain/ib/repo-types'
import { holdSplitOn } from '../src/domain/ib/split-hold-rule'
import { pauseForSplitLocked } from '../src/domain/run-pause'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import type { OpenSplit } from '../src/domain/split-open-find'
import { runIbMorning } from '../src/pipeline/ib-day'
import { detail, withPosition } from './ib-corrections-fixture'
import { IB_TODAY, ibDaySetup, seedCloses, silence } from './ib-day-fixture'
import { seedClose } from './ib-http-fixture'

/** The run of `withPosition` (a clock of Tuesday 2026-12-08, the day the hold starts) paused for the split found. */
async function heldWith(open: Pick<OpenSplit, 'effectiveOn' | 'found' | 'seen'>) {
  const { s, id } = await withPosition()
  const run = { ...(await s.f.repos.ibRunRepo.get(id))!, strategy: 'ib' as const }
  const written = await pauseForSplitLocked(s.f.repos, run, { ...open, numerator: null, denominator: null, recorded: false, source: 'prices' }, {
    today: '2026-12-08', time: '04:30', at: 0,
  })
  written.cancelled?.turn?.done()
  return { s, id }
}
const jumped = (beforeOn: string, before: bigint, afterOn: string, after: bigint) =>
  ({ effectiveOn: afterOn, found: 'jump' as const, seen: { before, beforeOn, after, afterOn, afterAt: null, ratioNum: 2, ratioDen: 1 } })

describe('the 04:30 split check stores what it saw', () => {
  test('the 04:30 split check stores the evidence: closes with both prices, missing with none', async () => {
    const closes = await ibDaySetup()
    closes.f.settings[SPLIT_PAUSE_FROM] = '2026-12-01'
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

describe('the detail words a hold from its event', () => {
  test('a closes hold keeps its prices after the closes stored now change', async () => {
    const { s, id } = await heldWith(jumped('2026-12-04', 100_000n, '2026-12-07', 50_000n))
    await seedClose(s, 'TQQQ', '2026-12-04', 100_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 50_000n)
    const before = (await detail(s, id)).splitHold
    expect(before).toMatchObject({
      effectiveOn: '2026-12-07', found: 'jump', numerator: null, denominator: null, question: true,
      seen: { before: '100000', beforeOn: '2026-12-04', after: '50000', afterOn: '2026-12-07', ratioNum: 2, ratioDen: 1 },
    })
    await seedClose(s, 'TQQQ', '2026-12-04', 400_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 390_000n)
    expect((await detail(s, id)).splitHold).toEqual(before)
  })

  test('a missing hold reads no prices, whatever is stored now', async () => {
    const { s, id } = await heldWith({ effectiveOn: '2026-12-07', found: 'missing', seen: null })
    await seedClose(s, 'TQQQ', '2026-12-04', 100_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 50_000n)
    expect((await detail(s, id)).splitHold).toMatchObject({ effectiveOn: '2026-12-07', found: 'missing', seen: null, question: true })
  })

  test('a premarket hold is of the hold day, with the last close and the price of the day', async () => {
    const { s, id } = await heldWith(jumped('2026-12-07', 1_000_000n, '2026-12-08', 505_000n))
    expect((await detail(s, id)).splitHold).toMatchObject({
      effectiveOn: '2026-12-08', found: 'jump', seen: { before: '1000000', beforeOn: '2026-12-07', after: '505000', afterOn: '2026-12-08', ratioNum: 2, ratioDen: 1 },
    })
  })
})

describe('the day a split would take effect', () => {
  test('the hold\'s own day for premarket, else the day before', () => {
    expect(holdSplitOn({ fromDate: '2026-12-08', splitTrigger: 'premarket' })).toBe('2026-12-08')
    for (const splitTrigger of ['closes', 'missing', null] as const) expect(holdSplitOn({ fromDate: '2026-12-08', splitTrigger })).toBe('2026-12-07')
  })
})
