import { describe, expect, test } from 'bun:test'
import type { TodayAnswerView } from '@st/telegram/split-pause'
import { scaleOrders, type OutOrder, type TodayAnswer } from '../src/domain/today-answer'
import type { Expect } from './type-assert'

// The Telegram package declares the shape it renders; the two are one.
export type SameShape = Expect<[TodayAnswer] extends [TodayAnswerView] ? ([TodayAnswerView] extends [TodayAnswer] ? true : false) : false>

const buyLoc = (shares: number, price: bigint): OutOrder => ({ side: 'buy', type: 'loc', shares, price, then: null })
const TWO_FOR_ONE = { numerator: 2, denominator: 1 }
const ONE_FOR_TEN = { numerator: 1, denominator: 10 }

describe('scaleOrders', () => {
  test('shares times the ratio and the price divided by it; the order as it was sent stays', () => {
    expect(scaleOrders([buyLoc(14, 612_000n)], TWO_FOR_ONE)).toEqual([{ ...buyLoc(14, 612_000n), then: { shares: 28, price: 306_000n } }])
    expect(scaleOrders([buyLoc(14, 612_300n)], ONE_FOR_TEN)[0]!.then).toEqual({ shares: 1, price: 6_123_000n })
  })

  test('an order that scales to no share has no new figures', () => {
    expect(scaleOrders([buyLoc(5, 612_000n)], ONE_FOR_TEN)[0]!.then).toBeNull()
  })

  test('the price is rounded to the cent', () => {
    expect(scaleOrders([buyLoc(2, 612_500n)], TWO_FOR_ONE)[0]!.then).toEqual({ shares: 4, price: 306_300n })
    expect(scaleOrders([buyLoc(3, 100_000n)], { numerator: 3, denominator: 1 })[0]!.then).toEqual({ shares: 9, price: 33_300n })
  })

  test('a market order has no price in either terms', () => {
    const market: OutOrder = { side: 'sell', type: 'market', shares: 10, price: null, then: null }
    expect(scaleOrders([market], TWO_FOR_ONE)[0]!.then).toEqual({ shares: 20, price: null })
  })

  test('without a ratio there are no new figures', () => {
    const scaled = scaleOrders([buyLoc(14, 612_000n)], TWO_FOR_ONE)
    expect(scaleOrders(scaled, null)).toEqual([buyLoc(14, 612_000n)])
  })
})
