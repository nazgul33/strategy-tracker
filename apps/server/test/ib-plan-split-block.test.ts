import { describe, expect, test } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { planDto } from '../src/domain/ib/day-log'
import { loadIbParts } from '../src/domain/ib/load'
import type { IbSplitBlock } from '../src/domain/ib/split-block'
import { splitMismatchViews, type IbSplitMismatchView } from '../src/domain/ib/split-views'
import { planView } from '../src/domain/ib/view'
import { makeFakes } from './http-fakes'
import { NO_ASSUMED } from './ib-assumed-fixture'
import { addIbRun, IB_PREV, IB_TODAY, ibFill, seedCloses } from './ib-day-fixture'

const EXPECTED = { entryId: 1, effectiveOn: IB_TODAY, numerator: 2, denominator: 1, ratioText: '2 : 1' }
const BLOCKS: IbSplitBlock[] = [
  { kind: 'merge', ownerOn: IB_PREV, providerOn: IB_TODAY, ratioNum: 2, ratioDen: 1 },
  { kind: 'books', effectiveOn: IB_TODAY, ratioNum: 1, ratioDen: 10, fault: 'negative-shares' },
  { kind: 'jump', ratioNum: 2, ratioDen: 1, lastClose: 1_000_000n, price: 505_000n },
]
const MISMATCH: IbSplitMismatchView = { effectiveOn: IB_TODAY, ratioNum: 3, ratioDen: 2, recordedNum: 2, recordedDen: 1 }

async function inputs(o: { status?: 'paused' } = {}) {
  const f = makeFakes()
  const runId = await addIbRun(f, 'TQQQ', 'Tq', '2026-12-01')
  await ibFill(f, runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedCloses(f, 'TQQQ', [[IB_PREV, 1_000_000n]])
  await f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 1_000_000n, source: 'premarket' })
  if (o.status) await f.repos.ibRunRepo.updateStatus(runId, o.status, null)
  const run = (await f.repos.ibRunRepo.get(runId))!
  const read = await ensureCycle(run, f.repos, IB_TODAY)
  return { f, runId, run, read, input: { run, cycle: read.cycle, morning: read.morning, storedRef: await f.repos.ibRefPriceRepo.get('TQQQ', IB_TODAY), date: IB_TODAY, ...NO_ASSUMED } }
}

describe('planView with a split block', () => {
  test.each(BLOCKS)('planView with a $kind block is blocked split-$kind with no orders and keeps the block', async (block) => {
    const { input } = await inputs()
    expect(planView(input)).toMatchObject({ blocked: null, splitBlock: null, splitMismatches: [] })
    const plan = planView({ ...input, splitBlock: block })
    expect(plan).toMatchObject({ blocked: `split-${block.kind}`, orders: [], splitBlock: block, provisional: false, date: IB_TODAY, shares: 10 })
  })

  test('a paused run stays paused and an expected split stays split-expected, the block kept', async () => {
    const { input } = await inputs()
    const block = BLOCKS[0]!
    expect(planView({ ...input, splitBlock: block, expectedSplit: EXPECTED })).toMatchObject({ blocked: 'split-expected', splitBlock: block, expectedSplit: EXPECTED, orders: [] })
    const paused = await inputs({ status: 'paused' })
    expect(planView({ ...paused.input, splitBlock: block, expectedSplit: EXPECTED })).toMatchObject({ blocked: 'paused', splitBlock: block, orders: [] })
  })

  test('a block comes before the cycle\'s end and a missing close', async () => {
    const { input } = await inputs()
    const block = BLOCKS[1]!
    expect(planView({ ...input, morning: { ...input.morning, lastClose: null }, splitBlock: block }).blocked).toBe('split-books')
    expect(planView({ ...input, morning: { ...input.morning, kind: 'cycle-ended' }, splitBlock: block, waiting: true }).blocked).toBe('split-books')
    expect(planView({ ...input, morning: { ...input.morning, lastClose: null } }).blocked).toBe('no-close')
  })

  test('splitMismatches are given back as they are, also on a blocked plan', async () => {
    const { input } = await inputs()
    expect(planView({ ...input, splitMismatches: [MISMATCH] }).splitMismatches).toEqual([MISMATCH])
    expect(planView({ ...input, splitBlock: BLOCKS[0]!, splitMismatches: [MISMATCH] })).toMatchObject({ blocked: 'split-merge', splitMismatches: [MISMATCH] })
  })

  test('a caller that leaves the block or the mismatches out does not compile', async () => {
    const { input } = await inputs()
    const { splitBlock: _b, splitMismatches: _m, ...rest } = input
    // each field is proved required on its own
    // @ts-expect-error splitBlock is required
    const noBlock = () => planView({ ...rest, splitMismatches: [] })
    // @ts-expect-error splitMismatches is required
    const noMismatches = () => planView({ ...rest, splitBlock: null })
    expect(noBlock).toBeInstanceOf(Function)
    expect(noMismatches).toBeInstanceOf(Function)
  })

  test('a plan blocked split-jump goes through planDto with its prices as decimal strings', async () => {
    const { input } = await inputs()
    const jump = BLOCKS[2]!
    const dto = planDto(planView({ ...input, splitBlock: jump }))
    expect(dto).toMatchObject({ blocked: 'split-jump', splitBlock: { kind: 'jump', ratioNum: 2, ratioDen: 1, lastClose: '1000000', price: '505000' } })
    expect(planDto(planView({ ...input, splitBlock: BLOCKS[0]! })).splitBlock as unknown).toEqual(BLOCKS[0])
  })
})

describe('splitMismatchViews', () => {
  test('lists an answer of another ratio, the recorded ratio beside it; an answer of the recorded ratio and an unanswered split are no mismatch', async () => {
    const { f, runId } = await inputs()
    const split = (day: string, n: number, d: number) => f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: day, numerator: n, denominator: d }, [], null)
    const answer = (day: string, n: number, d: number) =>
      f.repos.ibCorrectionRepo.insert({ runId, kind: 'split', effectiveOn: day, ratioNum: n, ratioDen: d, shares: null, avgPrice: null, amountCents: null, note: null })
    await split('2026-12-08', 2, 1)
    await split('2026-12-09', 3, 2)
    await split('2026-12-10', 5, 4)
    await answer('2026-12-08', 3, 2)
    await answer('2026-12-09', 6, 4)
    const parts = await loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, '2026-12-11')
    expect(splitMismatchViews(parts, parts.cycles.at(-1)!)).toEqual([{ effectiveOn: '2026-12-08', ratioNum: 3, ratioDen: 2, recordedNum: 2, recordedDen: 1 }])
  })

  test('is empty for a cycle that is not the latest', async () => {
    const { f, runId } = await inputs()
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }, [], null)
    await f.repos.ibCorrectionRepo.insert({ runId, kind: 'split', effectiveOn: '2026-12-08', ratioNum: 3, ratioDen: 2, shares: null, avgPrice: null, amountCents: null, note: null })
    const parts = await loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, '2026-12-11')
    const first = parts.cycles[0]!
    expect(splitMismatchViews({ ...parts, cycles: [first, { ...first, id: 99, seq: 2, startDate: '2026-12-20' }] }, first)).toEqual([])
  })
})
