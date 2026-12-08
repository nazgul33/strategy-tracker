import { describe, test, expect } from 'bun:test'
import { acceptEnd, endsBody } from './ib-accept-end'
import { detail, noBuy, post } from './ib-corrections-fixture'
import { seedClose, seedIbFill } from './ib-http-fixture'

/** A run of 9 shares at 100.00 (cash 1100.00 of 2000.00) and a recorded 1-for-10 split of 2026-12-08, which rounds the 9 shares down to none. */
async function nineShares() {
  const { s, id } = await noBuy()
  await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
  await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
  await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 1, denominator: 10 })
  return { s, id }
}
const body = (over: Record<string, unknown>) => ({ kind: 'manual', effectiveOn: '2026-12-08', shares: 1, avgPrice: '90', ...over })
const tOf = async (s: Awaited<ReturnType<typeof nineShares>>['s'], id: number) => (await detail(s, id)).plan.t

describe('"fix shares and price" books the cash the broker paid for a fraction', () => {
  test('amountCents is stored on the manual answer; the books gain it and T is unchanged', async () => {
    const { s, id } = await nineShares()
    const without = await nineShares()
    expect((await post(without.s, without.id, body({}))).status).toBe(201)
    const before = await detail(without.s, without.id)
    expect((await post(s, id, body({ amountCents: 12_345 }))).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'manual', effectiveOn: '2026-12-08', shares: 1, avgPrice: 900_000n, amountCents: 12_345 }])
    expect(without.s.f.ib.corrections[0]!.amountCents).toBeNull()
    const after = await detail(s, id)
    expect(after.books.shares).toBe(1)
    expect(after.books.cashCents).toBe(before.books.cashCents + 12_345)
    expect(await tOf(s, id)).toBe(before.plan.t)
    // Realized: the cash less the cost basis the correction removed, 9 x 100.00 - 1 x 90.00 = 810.00, as the cycle view reports it.
    const cycles = (a: typeof s) => a.req('GET', `/api/ib/runs/${id}/cycles`)
    expect((await cycles(s)).body).toMatchObject([{ seq: 1, realizedCents: 12_345 - 81_000 }])
  })

  test('0 shares only with cash: 0 shares without: 422 invalid-shares; amountCents 0, -1, 1.5 or "5": 422 invalid-amount', async () => {
    const { s, id } = await nineShares()
    expect(await post(s, id, body({ shares: 0 }))).toEqual({ status: 422, body: { error: 'invalid-shares' } })
    expect(await post(s, id, body({ shares: 0, amountCents: null }))).toEqual({ status: 422, body: { error: 'invalid-shares' } })
    expect(await post(s, id, body({ shares: -1, amountCents: 100 }))).toEqual({ status: 422, body: { error: 'invalid-shares' } })
    for (const amountCents of [0, -1, 1.5, '5']) {
      expect(await post(s, id, body({ amountCents }))).toEqual({ status: 422, body: { error: 'invalid-amount' } })
    }
    expect(s.f.ib.corrections).toEqual([])
  })

  test('a manual to 0 shares with cash ends the cycle: 409 ib-cycle-ends, then 201 with acceptCycleEnd', async () => {
    const { s, id } = await nineShares()
    const zero = body({ shares: 0, avgPrice: undefined, amountCents: 12_345 })
    expect(await post(s, id, zero)).toEqual({ status: 409, body: endsBody('2026-12-08', 1, []) })
    expect(s.f.ib.corrections).toEqual([])
    expect((await acceptEnd((a) => post(s, id, { ...zero, ...a }))).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'manual', effectiveOn: '2026-12-08', shares: 0, avgPrice: 0n, amountCents: 12_345 }])
    expect(s.f.ib.settles).toMatchObject([{ runId: id, how: 'close', endedCycle: true }])
    // The manual is dated the end morning, which belongs to the next cycle by date: cycle 1's own figures leave it out, so cycle 1 ends still
    // holding its shares with realizedCents 0, and cycle 2 books the whole cash (+12 345) with no cost removed. Known limit: the cost of the
    // rounded-away shares is booked as a loss in no cycle; the run's cash counts the fraction's cash once.
    expect((await s.req('GET', `/api/ib/runs/${id}/cycles`)).body).toMatchObject([
      { seq: 2, realizedCents: 12_345, ended: false }, { seq: 1, realizedCents: 0, ended: true },
    ])
  })

  test('taking the answer back removes shares, price and cash in one delete', async () => {
    const { s, id } = await nineShares()
    const first = await detail(s, id)
    const made = await post(s, id, body({ amountCents: 12_345 }))
    expect(made.status).toBe(201)
    expect((await s.req('DELETE', `/api/ib/runs/${id}/corrections/${made.body.id}`)).status).toBe(204)
    expect(s.f.ib.corrections).toEqual([])
    const after = await detail(s, id)
    expect(after.books).toEqual(first.books)
    expect(after.plan.t).toBe(first.plan.t)
  })

  test('a manual with cash on a day with no recorded split (not held, no expected split) answers 422 ib-manual-not-split and writes nothing', async () => {
    const { s, id } = await noBuy()
    await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
    await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
    const before = await detail(s, id)
    expect(await post(s, id, body({ amountCents: 12_345 }))).toEqual({ status: 422, body: { error: 'ib-manual-not-split' } })
    expect(s.f.ib.corrections).toEqual([])
    expect(s.f.ib.settles).toEqual([])
    expect((await detail(s, id)).books).toEqual(before.books)
  })
})
