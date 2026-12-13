import { describe, expect, test } from 'bun:test'
import { ensureCycle, refuseEndMorning } from '../src/domain/ib/cycles'
import { acceptEnd } from './ib-accept-end'
import { detail, post } from './ib-corrections-fixture'
import { booksOfCycle, M, nineShares, open, partsOf, soldOutBeforeM, splitTakesLast } from './ib-end-morning-fixture'
import { seedIbCorrection } from './ib-http-fixture'

const manualBody = { kind: 'manual', effectiveOn: M, shares: 0, amountCents: 12_345 }
const refusal = (f: () => void) => { try { f() } catch (e) { return (e as { kind?: string }).kind ?? String(e) } return null }

describe('the correction a cycle ends on belongs to the ended cycle (decision 7)', () => {
  test('a manual dated M with cash taking the last shares: cycle 1 ends with 0 shares, the cash and realized cash less the cost; cycle 2\'s pool includes the cash, its books do not count it', async () => {
    const { s, id } = await nineShares()
    const manual = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: M, shares: 0, avgPrice: 0n, amountCents: 12_345 })
    const { parts } = await ensureCycle((await s.f.repos.ibRunRepo.get(id))!, s.f.repos, M)
    expect(parts.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, '2026-12-01'], [2, M]])
    // 12 345 less the 90 000 the nine shares cost.
    expect(await booksOfCycle(s, id, 1)).toMatchObject({ books: { shares: 0, cashCents: 122_345, realizedCents: -77_655 }, corrections: [manual] })
    expect(parts.cycles[1]).toMatchObject({ poolCents: 122_345, surplusCents: 0 })
    expect(await booksOfCycle(s, id, 2)).toMatchObject({ books: { shares: 0, cashCents: 122_345, realizedCents: 0 }, corrections: [] })
  })

  test('the same for a split that floors to none, answered with "fix shares and price" and cash', async () => {
    const { s, id } = await nineShares()
    expect((await acceptEnd((a) => post(s, id, { ...manualBody, ...a }))).status).toBe(201)
    const manual = s.f.ib.corrections[0]!.id
    expect(await booksOfCycle(s, id, 1)).toMatchObject({ books: { shares: 0, cashCents: 122_345, realizedCents: -77_655 }, corrections: [manual] })
    expect(await booksOfCycle(s, id, 2)).toMatchObject({ books: { shares: 0, cashCents: 122_345, realizedCents: 0 }, corrections: [] })
    expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, poolCents: 122_345 })
  })

  test('the recorded split answered as it is (it floors the 9 shares left to none, no cash) is cycle 1\'s too: the pool is its cash and the cost of the 9 shares is written off', async () => {
    const { s, id } = await splitTakesLast()
    expect((await acceptEnd((a) => post(s, id, { kind: 'split', effectiveOn: M, ...a }))).status).toBe(201)
    const split = s.f.ib.corrections[0]!.id
    // +1 000 for the sale of one share, less the 90 000 the nine left cost.
    expect(await booksOfCycle(s, id, 1)).toMatchObject({ books: { shares: 0, cashCents: 111_000, realizedCents: -89_000, sells: 2 }, corrections: [split] })
    expect(await booksOfCycle(s, id, 2)).toMatchObject({ books: { shares: 0, cashCents: 111_000 }, corrections: [] })
  })

  test('a split that takes the nine shares of a cycle with no sale ends it too: it waits unanswered, the answer asks, cycle 2 opens on M with the cash as its pool', async () => {
    const { s, id } = await nineShares()
    expect((await partsOf(s, id)).cycles.map((c) => c.seq)).toEqual([1])
    // Unanswered, the end rests on the assumed split: cycle 1 stays the latest and its plan reads the end.
    expect(await detail(s, id)).toMatchObject({ cycle: { seq: 1, ended: false }, plan: { kind: 'cycle-ended', date: M, blocked: 'unsettled' } })
    const asked = await post(s, id, { kind: 'split', effectiveOn: M })
    expect(asked).toMatchObject({ status: 409, body: { error: 'ib-cycle-ends', endsOn: M, seq: 1 } })
    expect((await partsOf(s, id)).cycles.map((c) => c.seq)).toEqual([1])
    expect((await acceptEnd((a) => post(s, id, { kind: 'split', effectiveOn: M, ...a }))).status).toBe(201)
    const split = s.f.ib.corrections[0]!.id
    expect(await booksOfCycle(s, id, 1)).toMatchObject({ books: { shares: 0, sells: 1, cashCents: 110_000, realizedCents: -90_000 }, corrections: [split] })
    expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, startDate: M, poolCents: 110_000 })
    expect((await partsOf(s, id)).cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, '2026-12-01'], [2, M]])
  })

  test('the Corrections tab reads cycleSeq 1 for it; a cash correction dated M reads 2 and counts in cycle 2', async () => {
    const { s, id } = await nineShares()
    expect((await acceptEnd((a) => post(s, id, { ...manualBody, ...a }))).status).toBe(201)
    expect((await post(s, id, { kind: 'cash', amountCents: 5_000 })).status).toBe(201)
    expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body).toMatchObject([
      { kind: 'cash', effectiveOn: M, cycleSeq: 2 }, { kind: 'manual', effectiveOn: M, cycleSeq: 1 },
    ])
    expect(await booksOfCycle(s, id, 2)).toMatchObject({ books: { cashCents: 127_345 } })
    expect(await booksOfCycle(s, id, 1)).toMatchObject({ books: { cashCents: 122_345, shares: 0 } })
  })

  test('a manual dated M after a sell-out the day before (cycle 1 held nothing before M) belongs to cycle 2', async () => {
    const { s, id } = await soldOutBeforeM()
    await open(s, id)
    expect((await partsOf(s, id)).cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, '2026-12-01'], [2, M]])
    const made = await post(s, id, { kind: 'manual', effectiveOn: M, shares: 1, avgPrice: '90' })
    expect(made.status).toBe(201)
    expect(await booksOfCycle(s, id, 1)).toMatchObject({ books: { shares: 0, cashCents: 209_000 }, corrections: [] })
    expect(await booksOfCycle(s, id, 2)).toMatchObject({ books: { shares: 1 }, corrections: [made.body.id] })
    expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body).toMatchObject([{ kind: 'manual', cycleSeq: 2 }])
  })
})

describe('refuseEndMorning', () => {
  test('a split or a manual dated the latest cycle\'s start while the cycle before held shares: ib-end-morning-closed; "no split", cash and any other date: not', async () => {
    const { s, id } = await nineShares()
    expect((await acceptEnd((a) => post(s, id, { ...manualBody, ...a }))).status).toBe(201)
    const parts = await partsOf(s, id)
    expect(refusal(() => refuseEndMorning(parts, 'manual', M))).toBe('ib-end-morning-closed')
    expect(refusal(() => refuseEndMorning(parts, 'split', M))).toBe('ib-end-morning-closed')
    expect(refusal(() => refuseEndMorning(parts, 'none', M))).toBeNull()
    expect(refusal(() => refuseEndMorning(parts, 'cash', M))).toBeNull()
    expect(refusal(() => refuseEndMorning(parts, 'manual', '2026-12-09'))).toBeNull()
    expect(refusal(() => refuseEndMorning(parts, 'manual', '2026-12-07'))).toBeNull()
  })

  test('not for the first cycle, and not when the cycle before held nothing before M', async () => {
    const first = await nineShares()
    const one = await partsOf(first.s, first.id)
    expect(refusal(() => refuseEndMorning(one, 'manual', '2026-12-01'))).toBeNull()
    expect(refusal(() => refuseEndMorning(one, 'manual', M))).toBeNull()
    const { s, id } = await soldOutBeforeM()
    await open(s, id)
    const parts = await partsOf(s, id)
    expect(parts.cycles).toHaveLength(2)
    expect(refusal(() => refuseEndMorning(parts, 'manual', M))).toBeNull()
    expect(refusal(() => refuseEndMorning(parts, 'split', M))).toBeNull()
  })
})
