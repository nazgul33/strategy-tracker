import { describe, expect, test } from 'bun:test'
import { classifyOrderType, evidenceOf, kindOfType, NO_EVIDENCE, type SellOrderType } from '../src/domain/mr/order-type'

describe('classifyOrderType', () => {
  test.each<[string | null | undefined, SellOrderType]>([
    ['매도/STOP(시장가)', 'stop'],
    ['매도/STOP(지정가)', 'stop'],
    ['매도/stop(시장가)', 'stop'],
    ['매도/LOC', 'target'],
    ['매도/보통(지정가)', 'target'],
    ['매도 보통', 'target'],
    [' 매도 / loc ', 'target'],
    ['매도/보통(시장가)', 'market'],
    ['매도(시장가)', 'market'],
    ['매도 시장가', 'market'],
    ['정정(매도)', 'unknown'],
    ['매도', 'unknown'],
    ['매도 LOO', 'unknown'],
    ['매수/LOC', 'unknown'],
    ['매수/보통(시장가)', 'unknown'],
    ['', 'unknown'],
    [null, 'unknown'],
    [undefined, 'unknown'],
  ])('%p is %s', (text, type) => {
    expect(classifyOrderType(text)).toBe(type)
  })
})

describe('kindOfType', () => {
  test('maps a type to the order kind it is matched against', () => {
    expect(kindOfType('target')).toBe('sell_loc')
    expect(kindOfType('stop')).toBe('stop_sell')
    expect(kindOfType('market')).toBe('market_sell')
    expect(kindOfType('unknown')).toBeNull()
  })
})

describe('evidenceOf', () => {
  test('classifies the stored text and carries the price and quantity', () => {
    expect(evidenceOf({ orderType: '매도/LOC', orderPrice: 650000n, orderPriceRead: true, orderedShares: 44 })).toEqual({ type: 'target', orderPrice: 650000n, orderedShares: 44, orderTime: null })
    expect(evidenceOf({ orderType: '매수/LOC', orderTime: '22:00:25' })).toEqual({ type: 'unknown', orderPrice: null, orderedShares: null, orderTime: '22:00:25' })
  })

  test('an order price that was not read is no price, whatever the column holds', () => {
    expect(evidenceOf({ orderType: '매도/LOC', orderPrice: 0n, orderPriceRead: false })).toMatchObject({ orderPrice: null })
    expect(evidenceOf({ orderType: '매도/STOP(시장가)', orderPrice: 0n, orderPriceRead: true })).toMatchObject({ type: 'stop', orderPrice: 0n })
  })

  test('a row with no order columns carries no evidence', () => {
    expect(evidenceOf({})).toEqual({ ...NO_EVIDENCE, orderTime: null })
    expect(evidenceOf(undefined)).toEqual({ ...NO_EVIDENCE, orderTime: null })
    expect(evidenceOf(null)).toEqual({ ...NO_EVIDENCE, orderTime: null })
    expect(NO_EVIDENCE).toEqual({ type: 'unknown', orderPrice: null, orderedShares: null })
  })
})
