import { describe, expect, test } from 'bun:test'
import type { ISODate } from '@st/core'
import { brokerEvidenceOf, brokerOrderTypeText, isBrokerEvidence, isBrokerRow, pendingEvidence, readOf, type BrokerEvidence, type BrokerOrderKind } from '../src/domain/pending-evidence'
import { classifyOrderType, evidenceOf } from '../src/domain/mr/order-type'
import type { CaptureReadRow, PendingStrategy } from '../src/domain/vision-records-types'
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'

const day = '2026-12-18' as ISODate
const broker = (id: number): BrokerEvidence => brokerEvidenceOf({ brokerFillId: id, side: 'sell', filledOn: day, type: 'loc', price: 1_530_000n, shares: 10, orderTime: '09:31:05' })
const readOfId = (id: number) => ({ id, orderType: '매도/LOC' }) as unknown as CaptureReadRow

function stubReads() {
  const calls: [PendingStrategy, number[]][] = []
  return {
    calls,
    captureReadRepo: {
      async forPending(strategy: PendingStrategy, ids: number[]) {
        calls.push([strategy, [...ids]])
        return new Map(ids.map((i) => [i, readOfId(i)]))
      },
    },
  }
}

describe('pendingEvidence', () => {
  test('screenshot rows are read through forPending with their own ids only', async () => {
    const reads = stubReads()
    const fake = fakeBrokerEvidenceRepo([broker(9001)])
    const out = await pendingEvidence('vr', [{ id: 1 }, { id: 2, brokerFillId: null }, { id: 3, brokerFillId: 9001 }], { captureReadRepo: reads.captureReadRepo, brokerEvidenceRepo: fake })
    expect(reads.calls).toEqual([['vr', [1, 2]]])
    expect(fake.calls).toEqual([[9001]])
    expect([...out.keys()].sort()).toEqual([1, 2, 3])
    expect(out.get(3)).toEqual(broker(9001))
  })

  test('no forPending call when every row is a broker row, and no forFills call when none is', async () => {
    const onlyBroker = stubReads()
    await pendingEvidence('mr', [{ id: 3, brokerFillId: 9001 }], { captureReadRepo: onlyBroker.captureReadRepo, brokerEvidenceRepo: fakeBrokerEvidenceRepo([broker(9001)]) })
    expect(onlyBroker.calls).toEqual([])
    const onlyShots = fakeBrokerEvidenceRepo([broker(9001)])
    await pendingEvidence('mr', [{ id: 1 }], { captureReadRepo: stubReads().captureReadRepo, brokerEvidenceRepo: onlyShots })
    expect(onlyShots.calls).toEqual([])
  })

  test('a broker row has no entry when the lookup is absent or finds nothing', async () => {
    const rows = [{ id: 3, brokerFillId: 9001 }]
    expect((await pendingEvidence('ib', rows, { captureReadRepo: stubReads().captureReadRepo })).has(3)).toBe(false)
    expect((await pendingEvidence('ib', rows, { captureReadRepo: stubReads().captureReadRepo, brokerEvidenceRepo: fakeBrokerEvidenceRepo([]) })).has(3)).toBe(false)
  })
})

test('isBrokerEvidence tells a broker evidence from a read, and readOf answers the read or undefined', () => {
  const b = broker(1)
  const r = readOfId(5)
  expect(isBrokerEvidence(b)).toBe(true)
  expect(isBrokerEvidence(r)).toBe(false)
  expect(readOf(r)).toBe(r)
  expect(readOf(b)).toBeUndefined()
  expect(readOf(undefined)).toBeUndefined()
})

test('isBrokerRow is true only for a non-null brokerFillId', () => {
  expect(isBrokerRow({})).toBe(false)
  expect(isBrokerRow({ brokerFillId: null })).toBe(false)
  expect(isBrokerRow({ brokerFillId: 7 })).toBe(true)
})

const TABLE: [BrokerOrderKind, string, string, string][] = [
  ['limit', '매수/보통(지정가)', '매도/보통(지정가)', 'target'],
  ['market', '매수/시장가', '매도/시장가', 'market'],
  ['loc', '매수/LOC', '매도/LOC', 'target'],
  ['moc', '매수/MOC(시장가)', '매도/MOC(시장가)', 'market'],
  ['loo', '매수/LOO(지정가)', '매도/LOO(지정가)', 'unknown'],
  ['moo', '매수/MOO(시장가)', '매도/MOO(시장가)', 'market'],
]

test('brokerOrderTypeText gives each side and type its text', () => {
  for (const [type, buy, sell] of TABLE) {
    expect(brokerOrderTypeText('buy', type)).toBe(buy)
    expect(brokerOrderTypeText('sell', type)).toBe(sell)
  }
})

test('classifyOrderType reads target, market or unknown from each text', () => {
  for (const [type, , , cls] of TABLE) {
    expect(classifyOrderType(brokerOrderTypeText('sell', type))).toBe(cls as never)
    expect(classifyOrderType(brokerOrderTypeText('buy', type))).toBe('unknown')
  }
})

test('brokerEvidenceOf prices a market type 0 and keeps a limit price', () => {
  const base = { brokerFillId: 1, side: 'sell' as const, filledOn: day, shares: 3, orderTime: null }
  expect(brokerEvidenceOf({ ...base, type: 'moc', price: null })).toMatchObject({ orderType: '매도/MOC(시장가)', orderPrice: 0n, orderPriceRead: true })
  expect(brokerEvidenceOf({ ...base, type: 'loc', price: 1_530_000n }).orderPrice).toBe(1_530_000n)
})

test('evidenceOf over a broker evidence gives its class, order price, ordered shares and order time', () => {
  expect(evidenceOf(broker(1))).toEqual({ type: 'target', orderPrice: 1_530_000n, orderedShares: 10, orderTime: '09:31:05' })
})

test('brokerEvidenceOf throws on a priced type without a price', () => {
  const base = { brokerFillId: 1, side: 'sell' as const, filledOn: day, shares: 3, orderTime: null, price: null }
  for (const type of ['limit', 'loc', 'loo'] as const) expect(() => brokerEvidenceOf({ ...base, type })).toThrow('priced broker order without a price')
  expect(brokerEvidenceOf({ ...base, type: 'moc' }).orderPrice).toBe(0n)
})
