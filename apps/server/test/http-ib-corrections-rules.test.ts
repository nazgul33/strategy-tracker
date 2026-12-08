import { describe, expect, test } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, A_TICKER, order } from './ib-assumed-fixture'
import { FRI, assumedHttp, refused } from './ib-assumed-http-fixture'
import { detail, heldRun, noBuy, post, recordSplit, TUE_AM, withPosition } from './ib-corrections-fixture'
import { ibSetup, newIbRun, seedClose, seedIbCorrection, seedIbFill, startCycleOn } from './ib-http-fixture'

const AFTER_BUY = refused('ib-cash-after-buy')
const NOT_SPLIT = refused('ib-manual-not-split')
const cash = (amountCents: number, extra: Record<string, unknown> = {}) => ({ kind: 'cash', amountCents, ...extra })
const manual = (effectiveOn: string) => ({ kind: 'manual', effectiveOn, shares: 4, avgPrice: '55' })

describe('a cash correction', () => {
  test('before the first buy: 201, dated the cycle\'s start, the body\'s date not read', async () => {
    const { s, id } = await noBuy()
    expect(await post(s, id, cash(500, { effectiveOn: '2026-12-08', note: 'deposit' }))).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.ib.corrections).toMatchObject([{ runId: id, kind: 'cash', effectiveOn: '2026-12-01', amountCents: 500, note: 'deposit' }])
    expect((await detail(s, id)).books.cashCents).toBe(200_500)
  })

  test('a cash body\'s effectiveOn is not read: undefined, "2026-02-30", "2026-12-09", "2026-11-30" are each stored at the cycle\'s start', async () => {
    for (const effectiveOn of [undefined, '2026-02-30', '2026-12-09', '2026-11-30']) {
      const { s, id } = await noBuy()
      expect((await post(s, id, cash(1, { effectiveOn }))).status).toBe(201)
      expect(s.f.ib.corrections).toMatchObject([{ kind: 'cash', effectiveOn: '2026-12-01' }])
    }
  })

  test('cash after a booked buy and after an assumed buy answers ib-cash-after-buy', async () => {
    const booked = await withPosition()
    expect(await post(booked.s, booked.id, cash(100))).toEqual(AFTER_BUY)
    expect(booked.s.f.ib.corrections).toHaveLength(0)

    const s = await assumedHttp()
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_DAY, 310_200n)
    const before = s.stored()
    expect(await s.addCorrection(cash(100))).toEqual(AFTER_BUY)
    expect(s.stored()).toEqual(before)
    expect((await s.detail()).cashAdjustable).toBe(false)
  })

  test('cashAdjustable follows the rule: true before the first buy, false after', async () => {
    const { s, id } = await noBuy()
    expect((await detail(s, id)).cashAdjustable).toBe(true)
    await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
    expect((await detail(s, id)).cashAdjustable).toBe(false)
  })

  test('a paused run whose latest cycle has no buy: accepted and dated the cycle\'s start', async () => {
    const { s, id } = await noBuy()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect((await detail(s, id)).cashAdjustable).toBe(true)
    expect((await post(s, id, cash(500))).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'cash', effectiveOn: '2026-12-01', amountCents: 500 }])
  })

  test('a closed run whose latest cycle has no buy: accepted and dated the cycle\'s start (the rule ignores the status)', async () => {
    const { s, id } = await noBuy()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    expect((await detail(s, id)).cashAdjustable).toBe(true)
    expect(await post(s, id, cash(500))).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'cash', effectiveOn: '2026-12-01', amountCents: 500 }])
  })

  test('a cycle that waits to be settled: refused; once "Filled as assumed" opens the next cycle, accepted', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, '2026-12-01')
    await s.sent(FRI, [order('sell', 'moc', 'quarter', null, 10)])
    await s.close(FRI, 312_000n)
    const waiting = await s.detail()
    expect(waiting.plan.blocked).toBe('unsettled')
    expect(waiting.cashAdjustable).toBe(false)
    const before = s.stored()
    expect(await s.addCorrection(cash(100))).toEqual(AFTER_BUY)
    expect(s.stored()).toEqual(before)

    expect((await acceptEnd((a) => s.settle(FRI, a))).status).toBe(200)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect((await s.detail()).cashAdjustable).toBe(true)
    expect((await s.addCorrection(cash(100))).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'cash', effectiveOn: s.f.ib.cycles[1]!.startDate, amountCents: 100 }])
  })

  test('a no-funds run: refused with ib-cash-after-buy and cashAdjustable false', async () => {
    const s = await ibSetup('2026-12-07T15:00:00Z')
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 200, 100_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 200, 5n, '2026-12-08')
    await seedClose(s, 'TQQQ', '2026-12-11', 100_000n)
    s.setNow('2026-12-14T15:00:00Z')
    const d = await detail(s, id)
    expect(d.plan.blocked).toBe('no-funds')
    expect(d.cashAdjustable).toBe(false)
    expect(await post(s, id, cash(200_000))).toEqual(AFTER_BUY)
    expect(s.f.ib.corrections).toHaveLength(0)
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('a cycle that ended with funds whose next cycle has a buy: ib-cash-after-buy', async () => {
    const s = await ibSetup('2026-12-07T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    const fill = (side: string, shares: number, price: string, filledOn: string) => ({ side, shares, price, fee: '0', filledOn })
    await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 9, '110', '2026-12-07'))
    s.setNow('2026-12-08T15:00:00Z')
    await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...fill('sell', 9, '120', '2026-12-08'), ...a }))
    s.setNow('2026-12-09T15:00:00Z')
    expect((await detail(s, id)).cashAdjustable).toBe(true)
    await s.req('POST', `/api/ib/runs/${id}/fills`, fill('buy', 1, '100', '2026-12-09'))
    expect(s.f.ib.cycles).toHaveLength(2)
    expect((await detail(s, id)).cashAdjustable).toBe(false)
    expect(await post(s, id, cash(100))).toEqual(AFTER_BUY)
    expect(s.f.ib.corrections).toHaveLength(0)
  })

  test('stored cash and manual corrections still count in the books', async () => {
    const { s, id } = await withPosition()
    const before = (await detail(s, id)).books
    await seedIbCorrection(s, id, { kind: 'cash', effectiveOn: '2026-12-03', amountCents: 1_000 })
    expect((await detail(s, id)).books).toMatchObject({ shares: 10, cashCents: before.cashCents + 1_000 })
    await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: '2026-12-04', shares: 4, avgPrice: 550_000n })
    expect((await detail(s, id)).books).toMatchObject({ shares: 4, avg: '550000', cashCents: before.cashCents + 1_000 })
  })
})

describe('a manual correction ("fix shares and price")', () => {
  test('answers (a) a recorded split of its day, (b) a split hold, (c) an expected split from the entry\'s day; anything else: ib-manual-not-split', async () => {
    const a = await withPosition()
    await recordSplit(a.s)
    expect((await post(a.s, a.id, manual('2026-12-08'))).status).toBe(201)

    const b = await heldRun()
    expect((await post(b.s, b.id, manual('2026-12-07'))).status).toBe(201)
    expect(b.s.f.ib.runs.find((r) => r.id === b.id)).toMatchObject({ status: 'active', holdReason: null })

    const c = await assumedHttp(TUE_AM)
    await c.hold(100)
    await c.close(A_DAY, 310_000n)
    c.f.cal.seed([{ ticker: A_TICKER, effectiveOn: A_DAY }])
    expect((await c.detail()).plan.blocked).toBe('split-expected')
    expect((await c.addCorrection({ kind: 'manual', effectiveOn: A_NEXT, shares: 100, avgPrice: '31.5' })).status).toBe(201)
    expect((await c.detail()).plan).toMatchObject({ blocked: null, expectedSplit: null })

    const none = await withPosition()
    expect(await post(none.s, none.id, manual('2026-12-04'))).toEqual(NOT_SPLIT)
    expect(await post(none.s, none.id, manual('2026-12-08'))).toEqual(NOT_SPLIT)
    expect(none.s.f.ib.corrections).toHaveLength(0)

    const early = await assumedHttp(TUE_AM)
    await early.hold(100)
    early.f.cal.seed([{ ticker: A_TICKER, effectiveOn: A_NEXT }])
    expect(await early.addCorrection({ kind: 'manual', effectiveOn: A_DAY, shares: 100, avgPrice: '31.5' })).toEqual(NOT_SPLIT)
    expect(early.f.ib.corrections).toHaveLength(0)
  })

  test('an answered split stays ib-split-answered for manual', async () => {
    const { s, id } = await withPosition()
    await recordSplit(s)
    expect((await post(s, id, { kind: 'split', effectiveOn: '2026-12-08' })).status).toBe(201)
    expect(await post(s, id, manual('2026-12-08'))).toEqual(refused('ib-split-answered'))
    expect(s.f.ib.corrections).toHaveLength(1)
  })

  test('a manual answer on a held run dated before the start answers ib-before-start', async () => {
    const { s, id } = await heldRun()
    expect(await post(s, id, manual('2026-11-30'))).toEqual(refused('ib-before-start'))
    expect(s.f.ib.corrections).toHaveLength(0)
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
  })
})
