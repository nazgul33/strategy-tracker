import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { Db } from '../src/db/db-type'
import { freshRunIds } from './fresh-run-ids'
import type { IbClosing, NewIbCorrection, NewIbFill } from '../src/domain/ib/repo-types'
import { recordSplit } from './price-seed'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price split repository, owner answers (real repos)', () => {
  let db: Db
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
    nextRun = await freshRunIds(db)
  })

  let seq = 0
  const freshTicker = () => 'PO' + `${Date.now()}${seq++}`.slice(-10)
  let nextRun: () => number
  const freshRun = () => nextRun()
  const DAY = '2026-12-15'
  const split = (ticker: string, effectiveOn = DAY) => ({ ticker, effectiveOn, numerator: 2, denominator: 1 })
  const entry = (runId: number, over: Partial<NewIbCorrection> = {}): NewIbCorrection => ({
    runId, kind: 'split', effectiveOn: DAY, ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null, ...over,
  })
  const none = (runId: number) => entry(runId, { kind: 'none', ratioNum: null, ratioDen: null })
  const fill = (runId: number): NewIbFill => ({ runId, side: 'buy', shares: 1, price: 100_000n, fee: 0, filledOn: '2026-12-16', source: 'assumed', orderKind: 'main', orderPrice: null })
  const closing = (runId: number, cycleId: number): IbClosing => ({ cycleId, days: ['2026-12-16'], fills: [fill(runId)] })

  test('recordOwner with an answer stores the owner row and the correction together and answers its id', async () => {
    const ticker = freshTicker()
    const runId = freshRun()

    const out = await repos.priceSplitRepo.recordOwner(split(ticker), { entry: entry(runId), replaceId: null })

    expect(out).toEqual({ recorded: true, correctionId: expect.any(Number) })
    expect(await repos.priceSplitRepo.listForTicker(ticker)).toMatchObject([{ source: 'owner', effectiveOn: DAY, numerator: 2, denominator: 1 }])
    expect(await repos.ibCorrectionRepo.listForRun(runId)).toMatchObject([{ id: out.correctionId, kind: 'split', ratioNum: 2, ratioDen: 1 }])
  })

  test('recordOwner with replaceId deletes that correction in the same transaction', async () => {
    const ticker = freshTicker()
    const runId = freshRun()
    const otherRun = freshRun()
    const old = await repos.ibCorrectionRepo.insert(none(runId))
    const foreign = await repos.ibCorrectionRepo.insert(none(otherRun))

    const out = await repos.priceSplitRepo.recordOwner(split(ticker), { entry: entry(runId), replaceId: old })

    expect(out.recorded).toBe(true)
    expect((await repos.ibCorrectionRepo.listForRun(runId)).map((c) => [c.id, c.kind])).toEqual([[out.correctionId!, 'split']])
    // a replaceId is the run's own: another run's correction of that id would stay
    expect((await repos.ibCorrectionRepo.listForRun(otherRun)).map((c) => c.id)).toEqual([foreign])
    const second = await repos.priceSplitRepo.recordOwner(split(freshTicker()), { entry: entry(runId, { effectiveOn: '2026-12-16' }), replaceId: foreign })
    expect(second.recorded).toBe(true)
    expect((await repos.ibCorrectionRepo.listForRun(otherRun)).map((c) => c.id)).toEqual([foreign])
  })

  test('an answer that cannot be inserted leaves no owner row and the replaced correction in place', async () => {
    const ticker = freshTicker()
    const runId = freshRun()
    const old = await repos.ibCorrectionRepo.insert(none(runId))

    await expect(repos.priceSplitRepo.recordOwner(split(ticker), { entry: entry(runId, { kind: 'bogus' as never }), replaceId: old })).rejects.toThrow()

    expect(await repos.priceSplitRepo.listForTicker(ticker)).toEqual([])
    expect((await repos.ibCorrectionRepo.listForRun(runId)).map((c) => c.id)).toEqual([old])
  })

  test('a day that has a row already answers recorded false and writes no correction', async () => {
    const ticker = freshTicker()
    const runId = freshRun()
    await repos.priceSplitRepo.recordOwner(split(ticker))

    expect(await repos.priceSplitRepo.recordOwner({ ...split(ticker), numerator: 3 }, { entry: entry(runId), replaceId: null })).toEqual({ recorded: false, correctionId: null })

    expect(await repos.ibCorrectionRepo.listForRun(runId)).toEqual([])
  })

  test('recordOwner with a closing writes it in the same transaction', async () => {
    const ticker = freshTicker()
    const runId = freshRun()
    const cycleId = freshRun()

    await repos.priceSplitRepo.recordOwner(split(ticker), { entry: entry(runId), replaceId: null, closing: closing(runId, cycleId) })

    expect(await repos.ibSettleRepo.latestForCycle(runId, cycleId)).toMatchObject({ how: 'close', endedCycle: true, fillCount: 1 })
  })

  test('a closing that cannot be written leaves no owner row, no correction and the replaced one in place', async () => {
    const ticker = freshTicker()
    const runId = freshRun()
    const other = freshRun()
    const old = await repos.ibCorrectionRepo.insert(none(runId))

    await expect(repos.priceSplitRepo.recordOwner(split(ticker), { entry: entry(runId), replaceId: old, closing: closing(other, 1) })).rejects.toThrow(`run ${other}`)

    expect(await repos.priceSplitRepo.listForTicker(ticker)).toEqual([])
    expect((await repos.ibCorrectionRepo.listForRun(runId)).map((c) => c.id)).toEqual([old])
  })

  test('mergeOwner re-dates the moved corrections, deletes the owner row and answers true; a second call answers false and changes nothing', async () => {
    const ticker = freshTicker()
    const runId = freshRun()
    await repos.priceSplitRepo.recordOwner(split(ticker))
    const moved = await repos.ibCorrectionRepo.insert(entry(runId))
    const kept = await repos.ibCorrectionRepo.insert(entry(runId, { effectiveOn: '2026-12-10' }))

    expect(await repos.priceSplitRepo.mergeOwner(ticker.toLowerCase(), DAY, '2026-12-16', [moved])).toBe(true)

    expect(await repos.priceSplitRepo.listForTicker(ticker)).toEqual([])
    expect((await repos.ibCorrectionRepo.listForRun(runId)).map((c) => [c.id, c.effectiveOn])).toEqual([[kept, '2026-12-10'], [moved, '2026-12-16']])
    expect(await repos.priceSplitRepo.mergeOwner(ticker, DAY, '2026-12-17', [moved])).toBe(false)
    expect((await repos.ibCorrectionRepo.listForRun(runId)).map((c) => c.effectiveOn)).toEqual(['2026-12-10', '2026-12-16'])
  })

  test('mergeOwner does not touch a provider row, and its closing is written with it or not at all', async () => {
    const ticker = freshTicker()
    const runId = freshRun()
    const other = freshRun()
    const cycleId = freshRun()
    await recordSplit(db, split(ticker), [])
    const moved = await repos.ibCorrectionRepo.insert(entry(runId))
    expect(await repos.priceSplitRepo.mergeOwner(ticker, DAY, '2026-12-16', [moved], { runId, closing: closing(runId, cycleId) })).toBe(false)
    expect(await repos.ibSettleRepo.latestForCycle(runId, cycleId)).toBeNull()

    const owned = freshTicker()
    await repos.priceSplitRepo.recordOwner(split(owned))
    await expect(repos.priceSplitRepo.mergeOwner(owned, DAY, '2026-12-16', [moved], { runId, closing: closing(other, cycleId) })).rejects.toThrow(`run ${other}`)
    expect(await repos.priceSplitRepo.listForTicker(owned)).toMatchObject([{ source: 'owner' }])
    expect((await repos.ibCorrectionRepo.listForRun(runId)).map((c) => c.effectiveOn)).toEqual([DAY])

    expect(await repos.priceSplitRepo.mergeOwner(owned, DAY, '2026-12-16', [moved], { runId, closing: closing(runId, cycleId) })).toBe(true)
    expect(await repos.ibSettleRepo.latestForCycle(runId, cycleId)).toMatchObject({ how: 'close', endedCycle: true })
  })

  test('keepApart sets kept_apart: listForTicker reads keptApart true; a day with no owner row answers false', async () => {
    const ticker = freshTicker()
    await repos.priceSplitRepo.recordOwner(split(ticker))
    await recordSplit(db, split(ticker, '2026-12-20'), [])
    expect((await repos.priceSplitRepo.listForTicker(ticker)).map((r) => r.keptApart)).toEqual([false, false])

    expect(await repos.priceSplitRepo.keepApart(ticker.toLowerCase(), DAY)).toBe(true)

    expect((await repos.priceSplitRepo.listForTicker(ticker)).map((r) => r.keptApart)).toEqual([true, false])
    // a second call changes nothing and still answers true: the row is there (matched rows count)
    expect(await repos.priceSplitRepo.keepApart(ticker, DAY)).toBe(true)
    expect((await repos.priceSplitRepo.listForTicker(ticker)).map((r) => r.keptApart)).toEqual([true, false])
    expect(await repos.priceSplitRepo.keepApart(ticker, '2026-12-20')).toBe(false)
    expect(await repos.priceSplitRepo.keepApart(ticker, '2026-12-18')).toBe(false)
  })
})
