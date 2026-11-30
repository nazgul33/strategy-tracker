import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, A_TICKER, order } from './ib-assumed-fixture'
import { FRI, SETTLE_FIRST, WED, assumedHttp, refused, sellAtClose } from './ib-assumed-http-fixture'

const cash = (amountCents: number, effectiveOn: string) => ({ kind: 'cash', effectiveOn, amountCents })
const BUY = order('buy', 'loc', 'main', 314_000n, 12)

/** 100 shares booked ($6,850 of cash left) and 12-07 assumed with a buy of 12 at its close of $31.02, which leaves $6,477.50. */
async function assumedBuy() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(A_DAY, [BUY])
  await s.close(A_DAY, 310_200n)
  return s
}

/**
 * 100 shares booked, a split recorded for 12-08 and 12-07 assumed with a sell of 60 at $31.20 in the share basis of that day (the stored
 * close is `storedClose`), which leaves 40 shares before the split.
 */
async function assumedSellBeforeSplit(numerator: number, denominator: number, source: 'provider' | 'owner', storedClose: bigint) {
  const s = await assumedHttp()
  await s.hold(100)
  s.f.priceSplits.push({ ticker: A_TICKER, effectiveOn: A_NEXT, numerator, denominator, source, recordedAt: '' })
  await s.sent(A_DAY, sellAtClose(60))
  await s.close(A_DAY, storedClose)
  return s
}

describe('IB corrections next to assumed days', () => {
  it('a cash correction is checked with the assumed fills before its day', async () => {
    const s = await assumedBuy()
    const before = s.stored()
    // The booked cash of $6,850 carries a withdrawal of $6,600; the $6,477.50 left after the assumed buy does not.
    expect(await s.addCorrection(cash(-660_000, A_NEXT))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.addCorrection(cash(-640_000, A_NEXT))).status).toBe(201)
    expect(await s.books()).toMatchObject({ shares: 112, cashCents: 647_750 - 640_000 })
    expect(await s.flags()).toEqual([[A_DAY, null]])
  })

  it('a cash correction dated the assumed day itself is not refused: that day gives way', async () => {
    const s = await assumedBuy()
    expect((await s.addCorrection(cash(-660_000, A_DAY))).status).toBe(201)
    expect(await s.flags()).toEqual([[A_DAY, 'misfit']])
    expect(await s.books()).toMatchObject({ shares: 100, cashCents: 685_000 - 660_000 })
    // A correction settles no day.
    expect(s.marks()).toEqual([])
  })

  it('a cash correction that fails on the booked entries alone keeps its own code', async () => {
    const s = await assumedBuy()
    const before = s.stored()
    expect(await s.addCorrection(cash(-690_000, A_NEXT))).toEqual(refused('ib-negative-cash'))
    expect(s.stored()).toEqual(before)
  })

  it('a cash correction the booked cash cannot carry but the cash after an earlier assumed sell can answers ib-settle-first', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    // 12-07: the close of $31.02 fills a sell of 60 for $1,861.20 less a fee of $1.30: $8,709.90 of cash are shown, $6,850 are booked.
    await s.sent(A_DAY, sellAtClose(60))
    await s.close(A_DAY, 310_200n)
    expect(await s.books()).toMatchObject({ shares: 40, cashCents: 870_990 })
    const before = s.stored()
    expect(await s.addCorrection(cash(-700_000, A_NEXT))).toEqual(SETTLE_FIRST)
    // More than the cash after the assumed sell: the own code stands.
    expect(await s.addCorrection(cash(-880_000, A_NEXT))).toEqual(refused('ib-negative-cash'))
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
  })

  it('an innocent write is not refused when a later booked sell rests on a later assumed buy', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    // 12-04: the high reaches the take-profit of 75 shares. 12-07: the close fills a buy of 12. 37 shares are shown.
    await s.sent(FRI, [order('sell', 'limit', 'take-profit', 362_000n, 75)])
    await s.close(FRI, 312_000n, 365_000n)
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    // A sell of 28 of those 37 is booked for 12-08: with the assumed sell of 12-04 alone only 25 would be left for it.
    await s.fill('sell', 28, 311_000n, A_NEXT)
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null]])
    const res = await s.addCorrection(cash(10_000, A_DAY))
    expect(res.status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ id: res.body.id, kind: 'cash', effectiveOn: A_DAY, amountCents: 10_000 }])
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null]])
    expect((await s.books()).shares).toBe(9)
  })

  it('a later assumed buy that keeps the cycle alive is not left out of the cycle-end check', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(FRI, [order('sell', 'limit', 'take-profit', 362_000n, 75)])
    await s.close(FRI, 312_000n, 365_000n)
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    // Booked: a sell of 25 for 12-08 and a buy of 1 for 12-09. With the assumed sell of 12-04 alone the holding would be empty on the
    // morning of 12-09, before that buy; the assumed buy of 12-07 leaves 12 shares, so the cycle does not end.
    await s.fill('sell', 25, 311_000n, A_NEXT)
    await s.fill('buy', 1, 311_000n, WED)
    expect((await s.books()).shares).toBe(100 - 75 + 12 - 25 + 1)
    expect((await s.addCorrection(cash(10_000, A_DAY))).status).toBe(201)
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null]])
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('answering a split dated after an assumed day counts that day\'s assumed fills', async () => {
    // A 2-for-1 split of the provider on 12-08: the stored close of 12-07 is the adjusted $15.60. (100 - 60) x 2 = 80 shares.
    const s = await assumedSellBeforeSplit(2, 1, 'provider', 156_000n)
    // Booked for 12-09: a sell of 70 of those 80.
    await s.fill('sell', 70, 155_000n, WED)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(10)
    // "No split" leaves 100 - 60 = 40 shares for the sell of 70. The booked fills alone carry it (100 - 70): the assumed sell would give way.
    const before = s.stored()
    expect(await s.addCorrection({ kind: 'none', effectiveOn: A_NEXT })).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    // "Split as assumed" changes nothing, and the assumed sell still counts.
    expect((await s.addCorrection({ kind: 'split', effectiveOn: A_NEXT })).status).toBe(201)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(10)
  })

  it('taking an answer back is checked the same way', async () => {
    // A 1-for-2 reverse split of the provider on 12-08, answered "no split": the stored close of 12-07 is the adjusted $62.40.
    const s = await assumedSellBeforeSplit(1, 2, 'provider', 624_000n)
    const answerId = await s.f.repos.ibCorrectionRepo.insert({
      runId: s.runId, kind: 'none', effectiveOn: A_NEXT, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null,
    })
    await s.fill('sell', 30, 620_000n, WED)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(100 - 60 - 30)
    // With the split assumed again the booked fills alone leave 100 / 2 - 30 = 20, but with the assumed sell only (100 - 60) / 2 = 20 shares
    // are there for the sell of 30: the assumed sell would give way.
    const before = s.stored()
    expect(await s.removeCorrection(answerId)).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
  })
})

describe('the owner\'s split next to assumed days', () => {
  it('entering a split by hand is checked with the assumed fills before its day', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, sellAtClose(60))
    await s.close(A_DAY, 312_000n)
    await s.fill('sell', 30, 620_000n, WED)
    expect((await s.books()).shares).toBe(10)
    // A 1-for-2 reverse split on 12-08: the booked fills alone leave 100 / 2 - 30 = 20, but with the assumed sell only (100 - 60) / 2 = 20
    // shares are there for the sell of 30: the assumed sell would give way.
    const before = s.stored()
    expect(await s.enterSplit({ effectiveOn: A_NEXT, ratioNum: 1, ratioDen: 2 })).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    // A 2-for-1 split fits: (100 - 60) x 2 - 30.
    const res = await s.enterSplit({ effectiveOn: A_NEXT, ratioNum: 2, ratioDen: 1 })
    expect(res).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, applied: true } })
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(50)
  })

  it('removing the owner\'s split is checked with the assumed fills before its day', async () => {
    // The owner's 2-for-1 split on 12-08, which the run assumes: (100 - 60) x 2 = 80 shares, and a sell of 70 booked for 12-09.
    const s = await assumedSellBeforeSplit(2, 1, 'owner', 312_000n)
    await s.fill('sell', 70, 155_000n, WED)
    expect((await s.books()).shares).toBe(10)
    // Without the split the booked fills still fit (100 - 70), but the assumed sell of 12-07 would have to give way.
    const before = s.stored()
    expect(await s.removeSplit(A_NEXT)).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
  })

  it('a split change of the run that only an assumed fill would carry answers ib-settle-first', async () => {
    const BUY_20 = [order('buy', 'loc', 'main', 314_000n, 20)]
    // Entering: 10 booked, 30 with the assumed buy of 12-07, and a sell of 8 booked for 12-09. A 1-for-2 reverse split on 12-08 leaves the
    // booked fills 10 / 2 - 8; with the assumed buy 30 / 2 - 8 = 7.
    const a = await assumedHttp()
    await a.hold(10)
    await a.sent(A_DAY, BUY_20)
    await a.close(A_DAY, 312_000n)
    await a.fill('sell', 8, 620_000n, WED)
    const before = a.stored()
    expect(await a.enterSplit({ effectiveOn: A_NEXT, ratioNum: 1, ratioDen: 2 })).toEqual(SETTLE_FIRST)
    expect(a.stored()).toEqual(before)

    // Removing: the owner's 2-for-1 split on 12-08, which the run assumes, and a sell of 15 booked for 12-09: 10 x 2 - 15 booked,
    // 30 x 2 - 15 shown. Without the split the booked fills leave 10 - 15; with the assumed buy 30 - 15.
    const r = await assumedHttp()
    await r.hold(10)
    r.f.priceSplits.push({ ticker: A_TICKER, effectiveOn: A_NEXT, numerator: 2, denominator: 1, source: 'owner', recordedAt: '' })
    await r.sent(A_DAY, BUY_20)
    await r.close(A_DAY, 312_000n)
    await r.fill('sell', 15, 155_000n, WED)
    expect((await r.books()).shares).toBe(45)
    const stored = r.stored()
    expect(await r.removeSplit(A_NEXT)).toEqual(SETTLE_FIRST)
    expect(r.stored()).toEqual(stored)
  })

  it('removing the owner\'s split keeps its own code when the booked fills alone do not fit without it', async () => {
    const s = await assumedSellBeforeSplit(2, 1, 'owner', 312_000n)
    await s.fill('sell', 130, 155_000n, WED)
    expect(await s.removeSplit(A_NEXT)).toEqual(refused('ib-split-in-use'))
    expect(s.f.priceSplits).toHaveLength(1)
  })
})
