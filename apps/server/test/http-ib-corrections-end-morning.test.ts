import { describe, expect, test } from 'bun:test'
import { autoMergeSplit } from '../src/domain/ib/split-merge-run'
import { acceptEnd } from './ib-accept-end'
import { detail, post } from './ib-corrections-fixture'
import { booksOfCycle, M, open, soldOutBeforeM, splitTakesLast } from './ib-end-morning-fixture'
import { ibSetup, seedClose, seedIbCorrection, seedIbFill, type IbSetup } from './ib-http-fixture'
import { addRun, enter, TUE_AM } from './ib-owner-split-fixture'
import { depsOf, merge, provider } from './ib-split-merge-fixture'

const closed = { status: 422, body: { error: 'ib-end-morning-closed' } }
const manual = { kind: 'manual', effectiveOn: M, shares: 0, amountCents: 12_345 }
const stored = (s: IbSetup) => JSON.stringify([s.f.ib.corrections, s.f.ib.cycles, s.f.ib.settles, s.f.priceSplits], (_k, v) => (typeof v === 'bigint' ? String(v) : v))

/** The recorded split of M answered as it is: it takes the 9 shares left, cycle 1 ends and cycle 2 opens on M. */
async function answeredEnd() {
  const { s, id } = await splitTakesLast()
  expect((await acceptEnd((a) => post(s, id, { kind: 'split', effectiveOn: M, ...a }))).status).toBe(201)
  expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, startDate: M })
  return { s, id }
}

describe('a new correction on the end morning is refused once the next cycle has opened', () => {
  test('after a split dated M took cycle 1\'s last shares and cycle 2 opened, a manual with cash dated M answers 422 ib-end-morning-closed and writes nothing', async () => {
    const { s, id } = await answeredEnd()
    const before = stored(s)
    expect(await post(s, id, manual)).toEqual(closed)
    expect(await post(s, id, { ...manual, shares: 1, avgPrice: '90' })).toEqual(closed)
    expect(stored(s)).toBe(before)
    expect(await booksOfCycle(s, id, 1)).toMatchObject({ books: { shares: 0, cashCents: 111_000 } })
  })

  test('a split answer dated M through POST /corrections is refused, before it is found answered (ib:s: replies ib-action-failed: wire-ib-actions-ends)', async () => {
    const { s, id } = await answeredEnd()
    const before = stored(s)
    expect(await post(s, id, { kind: 'split', effectiveOn: M })).toEqual(closed)
    expect(stored(s)).toBe(before)
  })

  test('a cash correction on M is accepted and lands in cycle 2; a dated "no split" on M is not the refusal\'s', async () => {
    const { s, id } = await answeredEnd()
    expect((await post(s, id, { kind: 'cash', amountCents: 5_000 })).status).toBe(201)
    expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body).toMatchObject([{ kind: 'cash', cycleSeq: 2 }, { kind: 'split', cycleSeq: 1 }])
    expect(await booksOfCycle(s, id, 2)).toMatchObject({ books: { cashCents: 116_000 } })
    expect(await post(s, id, { kind: 'none', effectiveOn: M })).toEqual({ status: 422, body: { error: 'ib-split-answered' } })
  })

  test('a manual on M after a sell-out on the day before is accepted into cycle 2', async () => {
    const { s, id } = await soldOutBeforeM()
    await open(s, id)
    const made = await post(s, id, { kind: 'manual', effectiveOn: M, shares: 1, avgPrice: '90' })
    expect(made.status).toBe(201)
    expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body).toMatchObject([{ id: made.body.id, cycleSeq: 2 }])
  })

  test('an owner\'s split dated M is refused', async () => {
    const { s, id } = await answeredEnd()
    const before = stored(s)
    expect(await enter(s, id, { effectiveOn: M, ratioNum: 1, ratioDen: 10 })).toEqual(closed)
    expect(await enter(s, id, { effectiveOn: M, ratioNum: 1, ratioDen: 5 })).toEqual(closed)
    expect(stored(s)).toBe(before)
  })
})

describe('the merge that would move an answer onto the end morning', () => {
  const P = '2026-12-03'
  const O = '2026-12-04'
  /** Cycle 1's one share is taken by a manual dated P (cycle 2 starts on P); the owner's split of O (cycle 2's answer) and the provider's of P are a pair. */
  async function pairOntoEnd() {
    const s = await ibSetup(TUE_AM)
    const id = await addRun(s, 3, 'one')
    await seedIbFill(s, id, 'sell', 2, 950_000n, '2026-12-02')
    for (const day of ['2026-12-01', '2026-12-02', P, O, '2026-12-07']) await seedClose(s, 'TQQQ', day, 900_000n)
    await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: P, shares: 0, avgPrice: 0n, amountCents: 100 })
    await seedIbCorrection(s, id, { kind: 'split', effectiveOn: O, ratioNum: 1, ratioDen: 2 })
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: O, numerator: 1, denominator: 2 })
    await provider(s, P, 1, 2)
    expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, startDate: P })
    return { s, id }
  }

  test('the owner\'s merge is refused: 422 ib-end-morning-closed, nothing written', async () => {
    const { s, id } = await pairOntoEnd()
    const before = stored(s)
    expect(await merge(s, id, { action: 'merge' }, O)).toEqual(closed)
    expect(stored(s)).toBe(before)
  })

  test('the automatic merge asks: nothing is written', async () => {
    const { s } = await pairOntoEnd()
    const before = stored(s)
    expect(await autoMergeSplit(depsOf(s), { ticker: 'TQQQ', effectiveOn: P, numerator: 1, denominator: 2 })).toMatchObject({ outcome: 'asked' })
    expect(stored(s)).toBe(before)
  })
})
