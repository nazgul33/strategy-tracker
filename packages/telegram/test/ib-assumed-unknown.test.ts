import { describe, expect, test } from 'bun:test'
import { assumedDayBlocks, type IbAssumedDayLine } from '../src/ib-assumed'

const DAY: IbAssumedDayLine = {
  date: '2026-12-07', close: 100_000n, high: 120_000n, flag: null,
  rows: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: null, shares: 5, outcome: 'uncertain', fillPrice: null, place: null, seen: null }],
}

describe('an assumed day row with a price that is missing', () => {
  test('en: the price reads "unknown", not "?"', () => {
    const blocks = assumedDayBlocks([DAY], 'en')
    const block = blocks[0] as string[]
    expect(block[1]).toBe('  uncertain   Sell limit 5 @ unknown (take-profit): the stored prices do not show it reached while the order was live. If it filled, book it as a take-profit fill.')
    expect(blocks.flat().join('\n')).not.toContain('?')
  })

  test('ko: the price reads "알 수 없음", not "?"', () => {
    const blocks = assumedDayBlocks([DAY], 'ko')
    expect((blocks[0] as string[])[1]).toContain('5주 @ 알 수 없음')
    expect(blocks.flat().join('\n')).not.toContain('?')
  })
})
