import { describe, test, expect } from 'bun:test'
import { ibSetup, newIbRun, type IbSetup } from './ib-http-fixture'

const MON_AM = '2026-12-07T15:00:00Z'
const TUE_AM = '2026-12-08T15:00:00Z'
const TUE_5PM = '2026-12-08T22:00:00Z'
const WED_AM = '2026-12-09T15:00:00Z'

const fill = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0', filledOn })

// Cycle 1 opens on 2026-12-07 with 9 shares bought; the sell-out on 12-08 ends it, and cycle 2 opens on 12-09 once the order day has moved on.
async function endedRun() {
  const s = await ibSetup(MON_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  const buy = (await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 9, '110', '2026-12-07'))).body.id
  s.setNow(TUE_AM)
  const sell = (await s.req('POST', `/api/ib/runs/${id}/fills`, fill('sell', 9, '120', '2026-12-08'))).body.id
  return { s, id, buy, sell }
}

const snapshot = (s: IbSetup) => structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles, corrections: s.f.ib.corrections })

describe('cycles and fills', () => {
  test('a sell-out opens cycle 2 on the next order day, and the old fills keep cycleSeq 1', async () => {
    const { s, id } = await endedRun()
    expect(s.f.ib.cycles).toHaveLength(1)
    s.setNow(TUE_5PM)
    const detail = await s.req('GET', `/api/ib/runs/${id}`)
    expect(detail.body.cycle).toMatchObject({ seq: 2, startDate: '2026-12-09' })
    expect(s.f.ib.cycles).toHaveLength(2)
    const fills = await s.req('GET', `/api/ib/runs/${id}/fills`)
    expect(fills.body.map((f: any) => [f.side, f.cycleSeq])).toEqual([['sell', 1], ['buy', 1]])
  })

  test('a sell-out booked after the close opens cycle 2 in the same write', async () => {
    const s = await ibSetup(MON_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 9, '110', '2026-12-07'))
    s.setNow(TUE_5PM)
    await s.req('POST', `/api/ib/runs/${id}/fills`, fill('sell', 9, '120', '2026-12-08'))
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-09', openFillId: s.f.ib.fills[1]!.id })
  })

  test('editing the sell to fewer shares while cycle 2 is empty removes cycle 2; changing it back opens it again', async () => {
    const { s, id, sell } = await endedRun()
    s.setNow(TUE_5PM)
    await s.req('GET', `/api/ib/runs/${id}`)
    expect(s.f.ib.cycles).toHaveLength(2)

    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 8, '120', '2026-12-08'))).toEqual({ status: 204, body: null })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle).toMatchObject({ seq: 1, startDate: '2026-12-07', ended: false })
    expect(s.f.ib.cycles).toHaveLength(1)

    expect((await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 9, '120', '2026-12-08'))).status).toBe(204)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-09', openFillId: sell })
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle.seq).toBe(2)
  })

  test('deleting the sell while cycle 2 is empty removes cycle 2', async () => {
    const { s, id, sell } = await endedRun()
    s.setNow(TUE_5PM)
    await s.req('GET', `/api/ib/runs/${id}`)
    expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${sell}`)).toEqual({ status: 204, body: null })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.books.shares).toBe(9)
  })

  test('a refused write while cycle 2 is empty leaves cycle 2 in place', async () => {
    const { s, id, sell } = await endedRun()
    s.setNow(TUE_5PM)
    await s.req('GET', `/api/ib/runs/${id}`)
    const before = snapshot(s)
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 10, '120', '2026-12-08'))).toEqual({ status: 422, body: { error: 'ib-negative-shares' } })
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 9, '120', '2026-12-10'))).toEqual({ status: 422, body: { error: 'fill-date-in-future' } })
    expect(snapshot(s)).toEqual(before)
  })

  test('a fill dated inside cycle 1 while cycle 2 is empty goes into cycle 1 and removes cycle 2', async () => {
    const { s, id } = await endedRun()
    s.setNow(TUE_5PM)
    await s.req('GET', `/api/ib/runs/${id}`)
    const res = await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-08'))
    expect(res.status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(1)
    const fills = await s.req('GET', `/api/ib/runs/${id}/fills`)
    expect(fills.body.every((f: any) => f.cycleSeq === 1)).toBe(true)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.books.shares).toBe(1)
  })

  test('a cash correction dated inside cycle 1 while cycle 2 is empty freezes cycle 2 again with the new numbers', async () => {
    const { s, id } = await endedRun()
    s.setNow(TUE_5PM)
    await s.req('GET', `/api/ib/runs/${id}`)
    const surplus = s.f.ib.cycles[1]!.surplusCents
    const res = await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -500 })
    expect(res.status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-09', surplusCents: surplus - 500 })
    expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body[0]).toMatchObject({ cycleSeq: 1 })
  })

  describe('once a buy is booked in cycle 2', () => {
    async function withCycleTwo() {
      const r = await endedRun()
      r.s.setNow(WED_AM)
      const buy2 = (await r.s.req('POST', `/api/ib/runs/${r.id}/fills`, fill('buy', 1, '100', '2026-12-09'))).body.id
      return { ...r, buy2 }
    }

    test('the fill lands in cycle 2', async () => {
      const { s, id } = await withCycleTwo()
      const fills = await s.req('GET', `/api/ib/runs/${id}/fills`)
      expect(fills.body.map((f: any) => f.cycleSeq)).toEqual([2, 1, 1])
      expect((await s.req('GET', `/api/ib/runs/${id}`)).body.books.shares).toBe(1)
    })

    test('editing a cycle-1 fill answers ib-cycle-closed and changes nothing', async () => {
      const { s, id, buy } = await withCycleTwo()
      const before = snapshot(s)
      expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${buy}`, fill('buy', 8, '110', '2026-12-07'))).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
      expect(snapshot(s)).toEqual(before)
    })

    test('deleting a cycle-1 fill answers ib-cycle-closed and changes nothing', async () => {
      const { s, id, sell } = await withCycleTwo()
      const before = snapshot(s)
      expect(await s.req('DELETE', `/api/ib/runs/${id}/fills/${sell}`)).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
      expect(snapshot(s)).toEqual(before)
    })

    test('adding a fill dated 2026-12-08 answers ib-cycle-closed and changes nothing', async () => {
      const { s, id } = await withCycleTwo()
      const before = snapshot(s)
      expect(await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-08'))).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
      expect(snapshot(s)).toEqual(before)
    })

    test('a cycle-2 fill moved before the start of cycle 2 answers ib-cycle-closed', async () => {
      const { s, id, buy2 } = await withCycleTwo()
      const before = snapshot(s)
      expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${buy2}`, fill('buy', 1, '100', '2026-12-08'))).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
      expect(snapshot(s)).toEqual(before)
    })

    test('a correction dated inside cycle 1 answers ib-cycle-closed and changes nothing', async () => {
      const { s, id } = await withCycleTwo()
      const before = snapshot(s)
      const res = await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -500 })
      expect(res).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
      expect(snapshot(s)).toEqual(before)
    })

    test('a cycle-2 fill can still be edited and deleted', async () => {
      const { s, id, buy2 } = await withCycleTwo()
      expect((await s.req('PUT', `/api/ib/runs/${id}/fills/${buy2}`, fill('buy', 2, '100', '2026-12-09'))).status).toBe(204)
      expect((await s.req('DELETE', `/api/ib/runs/${id}/fills/${buy2}`)).status).toBe(204)
      expect(s.f.ib.cycles).toHaveLength(2)
    })

    test('a correction in cycle 2 makes the correction list report cycle 2', async () => {
      const { s, id } = await withCycleTwo()
      await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'cash', effectiveOn: '2026-12-09', amountCents: -500 })
      expect((await s.req('GET', `/api/ib/runs/${id}/corrections`)).body[0]).toMatchObject({ effectiveOn: '2026-12-09', cycleSeq: 2 })
    })
  })

  test('a cycle with only a correction cannot be removed, so a cycle-1 edit is closed', async () => {
    const { s, id, sell } = await endedRun()
    s.setNow(WED_AM)
    await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'cash', effectiveOn: '2026-12-09', amountCents: -500 })
    const before = snapshot(s)
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 8, '120', '2026-12-08'))).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    expect(snapshot(s)).toEqual(before)
  })

  test('a "no split" answer dated inside cycle 2 is not content: a cycle-1 edit still reopens cycle 1', async () => {
    const { s, id, sell } = await endedRun()
    s.setNow(WED_AM)
    await s.req('GET', `/api/ib/runs/${id}`)
    expect(s.f.ib.cycles).toHaveLength(2)
    await s.f.repos.ibCorrectionRepo.insert({ runId: id, kind: 'none', effectiveOn: '2026-12-09', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null })
    expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 8, '120', '2026-12-08'))).toEqual({ status: 204, body: null })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle).toMatchObject({ seq: 1, ended: false })
  })

  describe('a split recorded for a day of cycle 1 while cycle 2 is empty', () => {
    // Cycle 1 will assume the split again once cycle 2 is removed, so the write is checked on those books.
    async function closedRun(numerator: number, denominator: number) {
      const r = await endedRun()
      r.s.setNow(TUE_5PM)
      await r.s.req('GET', `/api/ib/runs/${r.id}`)
      expect(r.s.f.ib.cycles).toHaveLength(2)
      await r.s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator, denominator }, [], null)
      return r
    }

    test('a fill that fits only with the split is taken, and the reopened cycle then waits for the answer', async () => {
      // 9 bought, 18 after a 2-for-1 split, 9 sold: a second sell of 9 sells out.
      const { s, id } = await closedRun(2, 1)
      expect((await s.req('POST', `/api/ib/runs/${id}/fills`, fill('sell', 9, '60', '2026-12-08'))).status).toBe(201)
      expect(s.f.ib.cycles).toHaveLength(1)
      const detail = await s.req('GET', `/api/ib/runs/${id}`)
      expect(detail.body.cycle.seq).toBe(1)
      expect(detail.body.books.shares).toBe(0)
      expect(detail.body.plan.blocked).toBe('unsettled')
      expect(s.f.ib.cycles).toHaveLength(1)

      expect((await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'split', effectiveOn: '2026-12-08' })).status).toBe(201)
      expect(s.f.ib.cycles).toHaveLength(2)
      expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: '2026-12-09' })
    })

    test('a write the split would break is refused and cycle 2 stays', async () => {
      // 9 bought, 3 after a 1-for-3 reverse split, 9 sold: the reopened cycle would be 6 shares short.
      const { s, id, sell } = await closedRun(1, 3)
      const before = snapshot(s)
      const refused = { status: 422, body: { error: 'ib-negative-shares' } }
      expect(await s.req('POST', `/api/ib/runs/${id}/corrections`, { kind: 'cash', effectiveOn: '2026-12-08', amountCents: -500 })).toEqual(refused)
      expect(await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-08'))).toEqual(refused)
      expect(await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 8, '120', '2026-12-08'))).toEqual(refused)
      expect(snapshot(s)).toEqual(before)
      expect((await s.req('PUT', `/api/ib/runs/${id}/fills/${sell}`, fill('sell', 3, '120', '2026-12-08'))).status).toBe(204)
      expect(s.f.ib.cycles).toHaveLength(1)
    })
  })

  test('a fill dated before the start of cycle 1 answers ib-before-start', async () => {
    const { s, id } = await endedRun()
    const before = snapshot(s)
    expect(await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-04'))).toEqual({ status: 422, body: { error: 'ib-before-start' } })
    expect(snapshot(s)).toEqual(before)
  })
})
