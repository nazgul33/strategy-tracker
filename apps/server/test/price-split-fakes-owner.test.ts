import { describe, it, expect } from 'bun:test'
import type { IbClosing, NewIbCorrection, NewIbFill } from '../src/domain/ib/repo-types'
import { makePriceSplitFake } from './day-fakes'
import { makeFakes } from './http-fakes'
import { makeIbFakes } from './ib-fakes'

const SPLIT = { ticker: 'aaa', effectiveOn: '2026-12-15', numerator: 2, denominator: 1 }
const RUN = 1
const entry = (over: Partial<NewIbCorrection> = {}): NewIbCorrection => ({
  runId: RUN, kind: 'split', effectiveOn: '2026-12-15', ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null, ...over,
})
const fill = (runId: number, filledOn: string): NewIbFill => ({
  runId, side: 'buy', shares: 1, price: 100_000n, fee: 0, filledOn, source: 'assumed', orderKind: 'main', orderPrice: null,
})
const closing = (runId: number): IbClosing => ({ cycleId: 1, days: ['2026-12-16'], fills: [fill(runId, '2026-12-16')] })

describe('price split repository, owner answers (fakes with the IB answer hooks)', () => {
  it('recordOwner with an answer stores the owner row and the correction together and answers its id', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibCorrectionRepo } = f.repos

    const out = await priceSplitRepo.recordOwner(SPLIT, { entry: entry(), replaceId: null })

    expect(out.recorded).toBe(true)
    expect(out.correctionId).not.toBeNull()
    expect(await priceSplitRepo.listForTicker('AAA')).toMatchObject([{ source: 'owner', effectiveOn: '2026-12-15' }])
    expect(await ibCorrectionRepo.listForRun(RUN)).toMatchObject([{ id: out.correctionId, kind: 'split', ratioNum: 2, ratioDen: 1 }])
  })

  it('recordOwner with replaceId deletes that correction in the same transaction', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibCorrectionRepo } = f.repos
    const old = await ibCorrectionRepo.insert(entry({ kind: 'none', ratioNum: null, ratioDen: null }))
    const other = await ibCorrectionRepo.insert(entry({ runId: 2, kind: 'none', ratioNum: null, ratioDen: null }))

    const out = await priceSplitRepo.recordOwner(SPLIT, { entry: entry(), replaceId: old })

    expect(out.recorded).toBe(true)
    expect((await ibCorrectionRepo.listForRun(RUN)).map((c) => [c.id, c.kind])).toEqual([[out.correctionId!, 'split']])
    expect((await ibCorrectionRepo.listForRun(2)).map((c) => c.id)).toEqual([other])
  })

  it('an answer that cannot be inserted leaves no owner row and the replaced correction in place', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibCorrectionRepo } = f.repos
    const old = await ibCorrectionRepo.insert(entry({ kind: 'none', ratioNum: null, ratioDen: null }))

    await expect(priceSplitRepo.recordOwner(SPLIT, { entry: entry({ kind: 'bogus' as never }), replaceId: old })).rejects.toThrow()

    expect(await priceSplitRepo.listForTicker('AAA')).toEqual([])
    expect((await ibCorrectionRepo.listForRun(RUN)).map((c) => c.id)).toEqual([old])
  })

  it('a day that has a row already answers recorded false and writes nothing', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibCorrectionRepo } = f.repos
    await priceSplitRepo.recordOwner(SPLIT)

    expect(await priceSplitRepo.recordOwner({ ...SPLIT, numerator: 3 }, { entry: entry(), replaceId: null })).toEqual({ recorded: false, correctionId: null })

    expect(await ibCorrectionRepo.listForRun(RUN)).toEqual([])
  })

  it('recordOwner with a closing writes it in the same transaction', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibSettleRepo } = f.repos

    await priceSplitRepo.recordOwner(SPLIT, { entry: entry(), replaceId: null, closing: closing(RUN) })

    expect(await ibSettleRepo.latestForCycle(RUN, 1)).toMatchObject({ how: 'close', endedCycle: true, fillCount: 1 })
  })

  it('a closing that cannot be written leaves no owner row, no correction and the replaced one in place', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibCorrectionRepo } = f.repos
    const old = await ibCorrectionRepo.insert(entry({ kind: 'none', ratioNum: null, ratioDen: null }))

    await expect(priceSplitRepo.recordOwner(SPLIT, { entry: entry(), replaceId: old, closing: closing(2) })).rejects.toThrow('run 1')
    await expect(priceSplitRepo.recordOwner(SPLIT, { entry: entry(), replaceId: old, closing: { ...closing(RUN), fills: [fill(RUN, '2026-12-16'), fill(2, '2026-12-16')] } })).rejects.toThrow('run 2')

    expect(await priceSplitRepo.listForTicker('AAA')).toEqual([])
    expect((await ibCorrectionRepo.listForRun(RUN)).map((c) => c.id)).toEqual([old])
  })

  it('mergeOwner re-dates the moved corrections, deletes the owner row and answers true; a second call answers false and changes nothing', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibCorrectionRepo } = f.repos
    await priceSplitRepo.recordOwner(SPLIT)
    const moved = await ibCorrectionRepo.insert(entry())
    const kept = await ibCorrectionRepo.insert(entry({ effectiveOn: '2026-12-10' }))

    expect(await priceSplitRepo.mergeOwner('aaa', '2026-12-15', '2026-12-16', [moved])).toBe(true)

    expect(await priceSplitRepo.listForTicker('AAA')).toEqual([])
    expect((await ibCorrectionRepo.listForRun(RUN)).map((c) => [c.id, c.effectiveOn])).toEqual([[kept, '2026-12-10'], [moved, '2026-12-16']])
    expect(await priceSplitRepo.mergeOwner('aaa', '2026-12-15', '2026-12-17', [moved])).toBe(false)
    expect((await ibCorrectionRepo.listForRun(RUN)).map((c) => c.effectiveOn)).toEqual(['2026-12-10', '2026-12-16'])
  })

  it('mergeOwner writes its closing, and a closing that fails puts the row and the dates back', async () => {
    const f = makeFakes()
    const { priceSplitRepo, ibCorrectionRepo, ibSettleRepo } = f.repos
    await priceSplitRepo.recordOwner(SPLIT)
    const moved = await ibCorrectionRepo.insert(entry())

    await expect(priceSplitRepo.mergeOwner('aaa', '2026-12-15', '2026-12-16', [moved], { runId: RUN, closing: closing(2) })).rejects.toThrow('run 1')
    expect(await priceSplitRepo.listForTicker('AAA')).toMatchObject([{ source: 'owner' }])
    expect((await ibCorrectionRepo.listForRun(RUN)).map((c) => c.effectiveOn)).toEqual(['2026-12-15'])

    expect(await priceSplitRepo.mergeOwner('aaa', '2026-12-15', '2026-12-16', [moved], { runId: RUN, closing: closing(RUN) })).toBe(true)
    expect(await ibSettleRepo.latestForCycle(RUN, 1)).toMatchObject({ how: 'close', endedCycle: true })
  })

  it('keepApart sets keptApart: listForTicker reads it true; a day with no owner row answers false', async () => {
    const f = makeFakes()
    const { priceSplitRepo } = f.repos
    await priceSplitRepo.recordOwner(SPLIT)
    await priceSplitRepo.record({ ...SPLIT, effectiveOn: '2026-12-20' }, [], null)

    expect(await priceSplitRepo.keepApart('aaa', '2026-12-15')).toBe(true)

    expect((await priceSplitRepo.listForTicker('AAA')).map((r) => r.keptApart ?? false)).toEqual([true, false])
    // a second call changes nothing and still answers true: the row is there (matched rows count)
    expect(await priceSplitRepo.keepApart('aaa', '2026-12-15')).toBe(true)
    expect((await priceSplitRepo.listForTicker('AAA')).map((r) => r.keptApart ?? false)).toEqual([true, false])
    expect(await priceSplitRepo.keepApart('aaa', '2026-12-20')).toBe(false)
    expect(await priceSplitRepo.keepApart('aaa', '2026-12-18')).toBe(false)
  })

  it('a fake built without the IB hooks or the closing writer throws and leaves no owner row', async () => {
    const bare = makePriceSplitFake([], []).priceSplitRepo
    await expect(bare.recordOwner(SPLIT, { entry: entry(), replaceId: null })).rejects.toThrow('without IB answer hooks')
    expect(await bare.listForTicker('AAA')).toEqual([])
    const noCloser = makePriceSplitFake([], [], undefined, undefined, makeIbFakes().answers).priceSplitRepo
    await expect(noCloser.recordOwner(SPLIT, { entry: entry(), replaceId: null, closing: closing(RUN) })).rejects.toThrow('without a closing writer')
    expect(await noCloser.listForTicker('AAA')).toEqual([])
    await noCloser.recordOwner(SPLIT)
    await expect(noCloser.mergeOwner('aaa', '2026-12-15', '2026-12-16', [], { runId: RUN, closing: closing(RUN) })).rejects.toThrow('without a closing writer')
    await expect(noCloser.removeOwner('aaa', '2026-12-15', { runId: RUN, closing: closing(RUN) })).rejects.toThrow('without a closing writer')
    expect(await noCloser.listForTicker('AAA')).toMatchObject([{ source: 'owner', effectiveOn: '2026-12-15' }])
  })
})
