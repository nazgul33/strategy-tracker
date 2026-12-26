import { describe, expect, test } from 'bun:test'
import { confirmMrPendingFill, rejectMrPendingFill } from '../src/domain/mr/booking'
import { replaceInPlace } from '../src/domain/mr/replace'
import { brokerEvidenceOf, type BrokerEvidence } from '../src/domain/pending-evidence'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'
import { pressSetup, D, type PressFixture } from './mr-confirm-checked-fixture'

const BUY = `${D}:buy`
const SELL = `${D}:sell`

const sellEvidence = (id: number, over: Partial<Parameters<typeof brokerEvidenceOf>[0]> = {}): BrokerEvidence => brokerEvidenceOf({
  brokerFillId: id, side: 'sell', filledOn: D, type: 'loc', price: 1_530_000n, shares: 10, orderTime: '09:31:05', ...over,
})
const buyEvidence = (id: number): BrokerEvidence => brokerEvidenceOf({ brokerFillId: id, side: 'buy', filledOn: D, type: 'loc', price: 1_512_300n, shares: 10, orderTime: '09:30:00' })

/** A waiting broker row (no capture), with the evidence list the lookup knows. */
async function brokerSetup(evidence: readonly BrokerEvidence[], name = 'broker') {
  const t = await pressSetup(name)
  Object.assign(t.deps.repos, { brokerEvidenceRepo: fakeBrokerEvidenceRepo(evidence) })
  const brokerRow = (brokerFillId: number, over: Record<string, unknown> = {}): Promise<number> => t.f.repos.pendingRepo.insert({
    runId: t.runId, ticker: 'AAPL', captureId: null, brokerFillId, bucketIdx: null, side: 'buy', shares: 10, price: 1_512_300n, fee: 123, filledOn: D, status: 'pending', ...over,
  } as Parameters<typeof t.f.repos.pendingRepo.insert>[0])
  return { t, brokerRow }
}

const decisionsOf = (t: PressFixture) => JSON.stringify(t.f._stores.records.decisions, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

describe('MR broker rows in the review', () => {
  test('a broker row is shown on the left with source broker, no shot, no image and no edited tag', async () => {
    const { t, brokerRow } = await brokerSetup([buyEvidence(9001)])
    const id = await brokerRow(9001)
    const line = await t.keyOf(`L${id}`)
    expect(line.kind).toBe('new')
    expect(line.left).toMatchObject({ key: `L${id}`, source: 'broker', shot: null, captureId: null, hasImage: false, edited: false })
    expect(line.left!.tags.some((tag) => tag.t === 'edited')).toBe(false)
  })

  test('a broker row pairs same with a typed fill of equal price, shares and fee, and differs when the fee differs', async () => {
    const { t, brokerRow } = await brokerSetup([buyEvidence(9001), buyEvidence(9002)])
    const same = await brokerRow(9001)
    const apart = await brokerRow(9002, { shares: 5, price: 1_400_000n, fee: 100 })
    const fillSame = await t.book('buy', 10, '151.23', { bucketIdx: 0, fee: '1.23' })
    const fillApart = await t.book('buy', 5, '140.00', { bucketIdx: 1, fee: '0.50' })
    expect((await t.keyOf(`L${same}`)).kind).toBe('same')
    expect((await t.keyOf(`L${apart}`)).kind).toBe('differs')
    const before = JSON.stringify(t.f._stores.fills.find((f) => f.id === fillSame), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))

    await t.press({})

    expect(t.f._stores.pending.find((p) => p.id === same)!.status).toBe('confirmed')
    expect(t.f._stores.pending.find((p) => p.id === apart)!.status).toBe('pending')
    expect(JSON.stringify(t.f._stores.fills.find((f) => f.id === fillSame), (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toBe(before)
    expect(t.f._stores.fills.some((f) => f.id === fillApart)).toBe(true)
  })

  test('a second broker row of the same order is new beside the booked broker fill, and that fill is hand only from-broker', async () => {
    const { t, brokerRow } = await brokerSetup([buyEvidence(9001), buyEvidence(9002)])
    const first = await brokerRow(9001)
    await t.press({ [BUY]: { take: [`L${first}`] } })
    const bookedFill = t.f._stores.fills.at(-1)!
    expect(bookedFill).toMatchObject({ source: 'broker', brokerFillId: 9001 })

    const second = await brokerRow(9002, { price: 1_512_400n })
    const newLine = await t.keyOf(`L${second}`)
    expect(newLine.kind).toBe('new')
    expect(newLine.right).toBeNull()
    const fillLine = await t.keyOf(`R${bookedFill.id}`)
    expect(fillLine.kind).toBe('booked-only')
    expect(fillLine.right!.handOnly).toBe('from-broker')
    expect(fillLine.right!.source).toBe('broker')
  })
})

describe('MR broker rows booked', () => {
  test('the press books a ticked broker row with source broker, its brokerFillId and the order columns of its evidence', async () => {
    const { t, brokerRow } = await brokerSetup([sellEvidence(9001)])
    await t.book('buy', 10, '100.00', { bucketIdx: 0 })
    const id = await brokerRow(9001, { side: 'sell', price: 1_530_000n })

    const res = await t.press({ [SELL]: { take: [{ key: `L${id}`, bucketIdx: 0 }] } })

    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect(t.f._stores.fills.at(-1)).toMatchObject({
      side: 'sell', source: 'broker', brokerFillId: 9001, orderType: 'target', orderPrice: 1_530_000n, orderedShares: 10, orderTime: '09:31:05',
    })
  })

  test('a broker row booked or rejected writes no vision decision and is never edited', async () => {
    const { t, brokerRow } = await brokerSetup([buyEvidence(9001), buyEvidence(9002)])
    const take = await brokerRow(9001)
    const drop = await brokerRow(9002, { price: 1_400_000n })
    const before = decisionsOf(t)

    await t.press({ [BUY]: { take: [`L${take}`] } })
    expect(await rejectMrPendingFill(drop, t.deps)).toBe(true)

    expect(decisionsOf(t)).toBe(before)
    expect(t.f._stores.pending.map((p) => [p.id, p.status])).toEqual([[take, 'confirmed'], [drop, 'rejected']])
  })

  test('the single confirm books a broker row with source broker and its brokerFillId', async () => {
    const { t, brokerRow } = await brokerSetup([buyEvidence(9001)])
    const id = await brokerRow(9001)
    const before = decisionsOf(t)

    await confirmMrPendingFill(id, {}, t.deps)

    expect(t.f._stores.fills).toHaveLength(1)
    expect(t.f._stores.fills[0]).toMatchObject({ side: 'buy', source: 'broker', brokerFillId: 9001, shares: 10, price: 1_512_300n, fee: 123 })
    expect(decisionsOf(t)).toBe(before)
  })

  test('a replace in place by a broker row sets the fill\'s source to broker and its brokerFillId', async () => {
    const { t, brokerRow } = await brokerSetup([sellEvidence(9001)])
    await t.book('buy', 10, '100.00', { bucketIdx: 0 })
    const fillId = await t.book('sell', 10, '150.00', { bucketIdx: 0 })
    expect(t.f._stores.fills.find((f) => f.id === fillId)).toMatchObject({ source: 'manual' })
    const id = await brokerRow(9001, { side: 'sell', price: 1_530_000n })
    const row = (await t.f.repos.pendingRepo.get(id))!
    const fill = (await t.fills()).find((f) => f.id === fillId)!

    await replaceInPlace(row, fill, t.deps, { keepImage: false })

    expect(t.f._stores.fills.find((f) => f.id === fillId)).toMatchObject({
      source: 'broker', brokerFillId: 9001, price: 1_530_000n, orderType: 'target', orderPrice: 1_530_000n, orderedShares: 10, orderTime: '09:31:05',
    })
    expect(t.f._stores.pending.find((p) => p.id === id)!.status).toBe('confirmed')
  })

  test('a broker row the lookup misses books with order type unknown, as a row with no read does', async () => {
    const { t, brokerRow } = await brokerSetup([])
    await t.book('buy', 10, '100.00', { bucketIdx: 0 })
    const id = await brokerRow(9001, { side: 'sell', price: 1_530_000n })

    await t.press({ [SELL]: { take: [{ key: `L${id}`, bucketIdx: 0 }] } })

    expect(t.f._stores.fills.at(-1)).toMatchObject({ side: 'sell', source: 'broker', brokerFillId: 9001, orderType: 'unknown' })
  })

  test('a broker LOC sell is attributed as a screenshot read of 매도/LOC with the same values is', async () => {
    const legs = (runId: number) => [[0, 1_400_000n], [1, 1_530_000n]].map(([bucketIdx, limitPrice]) => ({
      runId, tradeDate: D, kind: 'sell_loc' as const, bucketIdx: bucketIdx as number, limitPrice: limitPrice as bigint, shares: 10, status: 'open' as const,
    }))
    const run = async (kind: 'broker' | 'shot') => {
      const { t, brokerRow } = await brokerSetup([sellEvidence(9001)], `attr-${kind}`)
      await t.book('buy', 10, '100.00', { bucketIdx: 0 })
      await t.book('buy', 10, '100.00', { bucketIdx: 1 })
      await t.f.repos.orderRepo.insertMany(legs(t.runId))
      const key = kind === 'broker'
        ? `L${await brokerRow(9001, { side: 'sell', price: 1_530_000n })}`
        : `L${await t.row({ side: 'sell', price: 1_530_000n, fee: 123 }, { orderType: '매도/LOC', orderPrice: 1_530_000n, orderPriceRead: true, orderedShares: 10, orderTime: '09:31:05', filledOn: D })}`
      const res = await t.press({ [SELL]: { take: [key] } })
      expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })
      const sold = t.f._stores.fills.at(-1)!
      return {
        sold: { bucketIdx: sold.bucketIdx, orderType: sold.orderType, orderPrice: sold.orderPrice, orderedShares: sold.orderedShares, orderTime: sold.orderTime },
        ledger: t.f._stores.ledger.map(({ kind: k, amountCents, ref }) => ({ k, amountCents, ref })),
        orders: t.f._stores.orders.map((o) => [o.bucketIdx, o.kind, o.status]),
      }
    }
    const broker = await run('broker')
    const shot = await run('shot')
    expect(broker.sold).toMatchObject({ bucketIdx: 1, orderType: 'target' })
    expect(broker).toEqual(shot)
  })
})
