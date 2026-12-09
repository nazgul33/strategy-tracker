import { describe, it, expect } from 'bun:test'
import { loadIbParts } from '../src/domain/ib/load'
import { enterIbSplit, replaceableAnswer } from '../src/domain/ib/owner-split'
import { acceptEnd, endsBody } from './ib-accept-end'
import { A_DAY, A_NEXT, A_TICKER } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { ibSetup, newIbRun, seedClose, seedIbCorrection, seedIbFill, startCycleOn } from './ib-http-fixture'
import { books, correct, DAY, enter, fill, hold, position, refused, statusOf, THREE_FOR_TWO, THU_AM } from './ib-owner-split-fixture'
import { nyNow } from './ny-now-fixture'

const stored = (s: Awaited<ReturnType<typeof position>>['s']) => structuredClone({ splits: s.f.priceSplits, corrections: s.f.ib.corrections, holds: s.f.ib.holds })

describe('an owner\'s split entered on a day the run answered already', () => {
  it('a stale replaceAnswer (another id) answers 409 again and writes nothing', async () => {
    const { s, id } = await position()
    const manual = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: DAY, shares: 21, avgPrice: 480_000n })
    const before = stored(s)
    for (const replaceAnswer of [manual + 1, 0, String(manual), null]) {
      const res = await enter(s, id, { ...THREE_FOR_TWO, replaceAnswer })
      expect([replaceAnswer, res.status, res.body.error, res.body.answer.id]).toEqual([replaceAnswer, 409, 'ib-split-answer-exists', manual])
    }
    expect(stored(s)).toEqual(before)
  })

  it('replaces a no-split marker given to a hold and a fix-shares-and-price given to an expected split (call 2)', async () => {
    const { s, id } = await position()
    await hold(s, id)
    const none = (await correct(s, id, { kind: 'none', effectiveOn: DAY })).body.id
    expect(s.f.ib.corrections).toMatchObject([{ id: none, kind: 'none' }])
    const res = await enter(s, id, { ...THREE_FOR_TWO, replaceAnswer: none })
    expect(res).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, applied: true, replaced: none } })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 3, ratioDen: 2 }])
    expect(statusOf(s, id)).toMatchObject({ status: 'active', holdReason: null })
    expect(await books(s, id)).toMatchObject({ shares: 15 })

    const listed = await assumedHttp('2026-12-08T15:00:00Z')
    await listed.hold(100)
    await listed.close(A_DAY, 310_000n)
    await listed.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 310_000n, source: 'premarket' })
    listed.f.cal.seed([{ ticker: A_TICKER, effectiveOn: A_NEXT }])
    const manual = (await listed.addCorrection({ kind: 'manual', effectiveOn: A_NEXT, shares: 200, avgPrice: '15.75' })).body.id
    expect((await listed.detail()).plan).toMatchObject({ blocked: null, expectedSplit: null })
    const body = { effectiveOn: A_NEXT, ratioNum: 2, ratioDen: 1 }
    expect((await listed.enterSplit(body)).body).toMatchObject({ error: 'ib-split-answer-exists', answer: { id: manual, kind: 'manual', shares: 200, avgPrice: '157500' } })
    const replaced = await listed.enterSplit({ ...body, replaceAnswer: manual })
    expect(replaced).toEqual({ status: 201, body: { id: listed.f.ib.corrections[0]!.id, applied: true, replaced: manual } })
    expect(listed.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 2, ratioDen: 1 }])
    expect(listed.f.priceSplits).toMatchObject([{ effectiveOn: A_NEXT, source: 'owner' }])
    expect(await listed.books()).toMatchObject({ shares: 200 })
  })

  it('an answer dated before the latest cycle\'s start and the answer the previous cycle ended on: 422 ib-cycle-closed', async () => {
    const s = await ibSetup('2026-12-07T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 20, 500_000n, '2026-12-02')
    await seedIbFill(s, id, 'sell', 10, 600_000n, '2026-12-03')
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 1, denominator: 20 }, [])
    const answer: number = (await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'split', effectiveOn: '2026-12-04', ...a }))).body.id
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: '2026-12-04' }])

    // the day of an earlier cycle: the lock of the latest cycle
    const before = structuredClone({ splits: s.f.priceSplits, corrections: s.f.ib.corrections })
    expect(await enter(s, id, { effectiveOn: '2026-12-03', ratioNum: 2, ratioDen: 1 })).toEqual(refused('ib-cycle-closed'))
    expect(structuredClone({ splits: s.f.priceSplits, corrections: s.f.ib.corrections })).toEqual(before)

    // the rule itself, for an answer of the day the cycle began on
    const parts = await loadIbParts((await s.f.repos.ibRunRepo.get(id))!, s.f.repos, '2026-12-07')
    const row = parts.corrections.find((c) => c.id === answer)!
    expect(replaceableAnswer(parts, row, false)).toBe(false)
    expect(replaceableAnswer(parts, { ...row, effectiveOn: '2026-12-05' }, false)).toBe(true)
    expect(replaceableAnswer(parts, { ...row, effectiveOn: '2026-12-05' }, true)).toBe(false)
    expect(replaceableAnswer(parts, { ...row, effectiveOn: '2026-12-03' }, false)).toBe(false)
    expect(replaceableAnswer(parts, { ...row, kind: 'cash', effectiveOn: '2026-12-05' }, false)).toBe(false)
  })

  it('one transaction: a correction insert that fails leaves no owner row and the old answer in place', async () => {
    const { s, id } = await position()
    const manual = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: DAY, shares: 21, avgPrice: 480_000n })
    const before = stored(s)
    const direct = async (body: unknown) => enterIbSplit((await s.f.repos.ibRunRepo.get(id))!, body, { repos: s.f.repos, now: nyNow(DAY, '10:00') })
    const recordOwner = s.f.repos.priceSplitRepo.recordOwner
    s.f.repos.priceSplitRepo.recordOwner = (split, answer) => recordOwner(split, answer === undefined ? answer : { ...answer, entry: { ...answer.entry, kind: 'bogus' as never } })
    await expect(direct({ ...THREE_FOR_TWO, replaceAnswer: manual })).rejects.toThrow('bogus')
    expect(stored(s)).toEqual(before)
    s.f.repos.priceSplitRepo.recordOwner = recordOwner
    expect((await enter(s, id, { ...THREE_FOR_TWO, replaceAnswer: manual })).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split' }])
  })

  it('a replace that ends the cycle asks 409 ib-cycle-ends and books with acceptCycleEnd', async () => {
    const { s, id } = await position()
    await hold(s, id)
    const manual = (await correct(s, id, { kind: 'manual', effectiveOn: DAY, shares: 10, avgPrice: '90' })).body.id
    s.setNow(THU_AM)
    expect((await fill(s, id, 'sell', 8)).status).toBe(201)
    const body = { effectiveOn: DAY, ratioNum: 4, ratioDen: 5, replaceAnswer: manual }
    const before = stored(s)
    expect(await enter(s, id, body)).toEqual({ status: 409, body: endsBody('2026-12-10', 1, []) })
    expect(stored(s)).toEqual(before)
    const res = await acceptEnd((a) => enter(s, id, { ...body, ...a }))
    expect(res).toEqual({ status: 201, body: { id: s.f.ib.corrections.find((c) => c.kind === 'split')!.id, applied: true, replaced: manual } })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 4, ratioDen: 5 }])
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: DAY, numerator: 4, denominator: 5, source: 'owner' }])
  })

  it('the note typed with the entry is stored on the new correction', async () => {
    const { s, id } = await position()
    const manual = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: DAY, shares: 21, avgPrice: 480_000n, note: 'old note' })
    expect((await enter(s, id, { ...THREE_FOR_TWO, note: 'as the broker shows', replaceAnswer: manual })).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', note: 'as the broker shows' }])
  })

  it('an entry with the ratio of a provider\'s split recorded one trading day away: 422 ib-split-near-recorded, nothing written; another ratio is taken', async () => {
    const { s, id } = await position()
    await seedClose(s, 'TQQQ', '2026-12-07', 900_000n)
    s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-12-07', numerator: 2, denominator: 1, source: 'provider', recordedAt: '' })
    const before = stored(s)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 2, ratioDen: 1 })).toEqual(refused('ib-split-near-recorded'))
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 6, ratioDen: 3 })).toEqual(refused('ib-split-near-recorded'))
    expect(stored(s)).toEqual(before)
    // another ratio is taken
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    // a provider's split of the same ratio five trading days away is not near
    const apart = await position()
    apart.s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-12-01', numerator: 3, denominator: 2, source: 'provider', recordedAt: '' })
    expect((await enter(apart.s, apart.id, THREE_FOR_TWO)).status).toBe(201)
  })

  it('a replaceAnswer whose answer was taken back meanwhile records the split as a fresh entry (replaced: null)', async () => {
    const { s, id } = await position()
    const manual = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: DAY, shares: 21, avgPrice: 480_000n })
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(409)
    // the answer is taken back between the 409 and the confirm
    s.f.ib.corrections.splice(0)
    const stale = await enter(s, id, { ...THREE_FOR_TWO, replaceAnswer: manual })
    expect(stale).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, applied: true, replaced: null } })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 3, ratioDen: 2 }])
    expect(s.f.ib.corrections).toHaveLength(1)
  })
})
