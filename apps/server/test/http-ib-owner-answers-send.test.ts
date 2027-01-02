import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { runIbMorning } from '../src/pipeline/ib-day'
import { AT_09_40, waiting, type Setup } from './ib-expected-split-fixture'
import { IB_TODAY, ibDaySetup, ibFill, seedCloses, silence, priceOfToday } from './ib-day-fixture'
import { json, loginAs, makeDeps } from './http-fakes'

const PRE = 1_010_000n
const AT_16_00 = () => new Date(`${IB_TODAY}T21:00:00Z`) // winter: New York is UTC-5
const SPLIT_TODAY = { effectiveOn: IB_TODAY, ratioNum: 2, ratioDen: 1 }
/** The price once the market has split, which the price source answers from his entry on: a stored price from before it is not kept. */
const SPLIT_PRE = PRE / 2n
const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)
const ordersSent = (s: Setup) => s.sent.filter((t) => t.includes('Infinite Buying orders for'))

/** The web app over the morning's fakes: the owner answers at `at` (09:40 by default) and the messages land in the morning's `sent`. */
async function webOver(s: Setup, at: () => Date = AT_09_40, price = PRE) {
  const app = createApp({
    ...makeDeps(s.f), send: s.deps.send, allowedChatIds: ['c1'], now: at, today: () => IB_TODAY, fetchPriceOfToday: async (_t, d) => priceOfToday(price, d),
  })
  const auth = await loginAs(app)
  return async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { ...json, ...auth }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
}

/** A run the 07:00 pass skipped for the split the calendar lists (`split-expected`). */
async function skipped(): Promise<Setup> {
  const s = await waiting({ premarket: PRE })
  expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
  expect(kinds(s)).toEqual(['skipped'])
  return s
}

describe("the owner's answers on a skipped morning send the orders at once", () => {
  test("the owner's split sends the run once, at once; the answer is unchanged", async () => {
    const restore = silence()
    try {
      const s = await skipped()
      const req = await webOver(s, AT_09_40, SPLIT_PRE)
      const before = s.sent.length
      const res = await req('POST', `/api/ib/runs/${s.runId}/splits`, SPLIT_TODAY)
      expect(res).toEqual({ status: 201, body: { id: expect.any(Number), applied: true, replaced: null } })
      expect(s.sent).toHaveLength(before + 1)
      expect(s.sent.at(-1)).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('"fix shares and price" and "no split" answers send it once', async () => {
    const restore = silence()
    try {
      const fixed = await skipped()
      const req = await webOver(fixed)
      const res = await req('POST', `/api/ib/runs/${fixed.runId}/corrections`, { kind: 'manual', effectiveOn: IB_TODAY, shares: 20, avgPrice: '50' })
      expect(res).toEqual({ status: 201, body: { id: expect.any(Number) } })
      expect(ordersSent(fixed)).toHaveLength(1)
      expect(kinds(fixed)).toEqual(['skipped', 'morning'])

      // "no split": the calendar's entry is answered by the provider's record, the owner says there was none
      const none = await skipped()
      await none.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [])
      const reqNone = await webOver(none)
      expect(await reqNone('POST', `/api/ib/runs/${none.runId}/corrections`, { kind: 'none', effectiveOn: IB_TODAY })).toEqual({ status: 201, body: { id: expect.any(Number) } })
      expect(ordersSent(none)).toHaveLength(1)
      expect(kinds(none)).toEqual(['skipped', 'morning'])
    } finally {
      restore()
    }
  })

  test('a pair decided sends it once', async () => {
    const restore = silence()
    try {
      const OWNER_ON = '2026-12-03'
      const PROVIDER_ON = '2026-12-04'
      const s = await ibDaySetup({}, { premarket: PRE })
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      await ibFill(s.f, s.runId, 'buy', 15, 1_000_000n, '2026-12-02')
      await seedCloses(s.f, 'TQQQ', [['2026-12-02', 1_000_000n], ['2026-12-03', 1_000_000n], ['2026-12-04', 1_000_000n], ['2026-12-07', 1_000_000n]])
      // the owner's day and the provider's are a day apart, both recorded before the morning
      await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
      await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: PROVIDER_ON, numerator: 2, denominator: 1 }, [])
      const req = await webOver(s)
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
      expect(s.f.ib.logs.map((l) => [l.kind, JSON.parse(l.stateJson).blocked])).toEqual([['skipped', 'split-merge']])
      const before = ordersSent(s).length

      expect(await req('POST', `/api/ib/runs/${s.runId}/splits/${OWNER_ON}/merge`, { action: 'merge' })).toEqual({ status: 204, body: null })
      expect(ordersSent(s)).toHaveLength(before + 1)
      expect(kinds(s)).toEqual(['skipped', 'morning'])
    } finally {
      restore()
    }
  })

  test('after the close nothing is sent; before it a run whose orders are out gets the cancel message, then a new list', async () => {
    const restore = silence()
    try {
      const late = await skipped()
      const reqLate = await webOver(late, AT_16_00)
      const before = late.sent.length
      expect((await reqLate('POST', `/api/ib/runs/${late.runId}/splits`, SPLIT_TODAY)).status).toBe(201)
      expect(late.sent).toHaveLength(before)
      expect(kinds(late)).toEqual(['skipped'])

      // a run the morning sent: no calendar entry, the 07:00 pass sends the orders
      const sentMorning = await waiting({ premarket: PRE })
      sentMorning.f.cal.rows.length = 0
      expect(await runIbMorning(sentMorning.deps, { kind: 'retry' })).toMatchObject({ sent: 1 })
      const rowsBefore = kinds(sentMorning)
      const count = sentMorning.sent.length
      const req = await webOver(sentMorning, AT_09_40, SPLIT_PRE)
      expect((await req('POST', `/api/ib/runs/${sentMorning.runId}/splits`, SPLIT_TODAY)).status).toBe(201)
      expect(kinds(sentMorning)).toEqual([...rowsBefore, 'cancelled', 'morning'])
      expect(sentMorning.sent).toHaveLength(count + 2)
      expect(sentMorning.sent.at(-2)).toContain('Cancel at your broker')
      expect(sentMorning.sent.at(-1)).toStartWith('New orders for today')
    } finally {
      restore()
    }
  })

  test('removing the owner\'s split that made a pair sends the skipped run once; a refused delete sends nothing', async () => {
    const restore = silence()
    try {
      const OWNER_ON = '2026-12-03'
      const s = await ibDaySetup({}, { premarket: PRE })
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], ['2026-12-07', 1_000_000n]])
      await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 2, denominator: 1 })
      await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 2, denominator: 1 }, [])
      const req = await webOver(s)
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
      expect(s.f.ib.logs.map((l) => JSON.parse(l.stateJson).blocked)).toEqual(['split-merge'])
      const before = ordersSent(s).length

      const refused = await req('DELETE', `/api/ib/runs/${s.runId}/splits/2026-12-02`)
      expect(refused.status).toBeGreaterThanOrEqual(400)
      expect(ordersSent(s)).toHaveLength(before)
      expect(kinds(s)).toEqual(['skipped'])

      expect(await req('DELETE', `/api/ib/runs/${s.runId}/splits/${OWNER_ON}`)).toEqual({ status: 204, body: null })
      expect(ordersSent(s)).toHaveLength(before + 1)
      expect(kinds(s)).toEqual(['skipped', 'morning'])
    } finally {
      restore()
    }
  })

  test('a run skipped split-books and answered none by a correction is sent at once', async () => {
    const restore = silence()
    try {
      const OWNER_ON = '2026-12-03'
      const s = await ibDaySetup({}, { premarket: PRE })
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], ['2026-12-07', 1_000_000n]])
      await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: OWNER_ON, numerator: 1, denominator: 10 }, [])
      await ibFill(s.f, s.runId, 'sell', 8, 1_000_000n, '2026-12-04')
      expect(await runIbMorning(s.deps, { kind: 'retry' })).toMatchObject({ skipped: 1 })
      expect(s.f.ib.logs.map((l) => JSON.parse(l.stateJson).blocked)).toEqual(['split-books'])
      const req = await webOver(s)

      expect(await req('POST', `/api/ib/runs/${s.runId}/corrections`, { kind: 'none', effectiveOn: OWNER_ON })).toEqual({ status: 201, body: { id: expect.any(Number) } })
      expect(ordersSent(s)).toHaveLength(1)
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })
})
