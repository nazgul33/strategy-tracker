import { describe, expect, test } from 'bun:test'
import { chunk, MAX_CHUNK } from '../src/ib-format'

describe('chunk and a single long line', () => {
  test('a line longer than a chunk is cut every MAX_CHUNK characters, in order', () => {
    const out = chunk(['head', 'x'.repeat(9_000), 'tail'])
    expect(out).toEqual(['head', 'x'.repeat(4_000), 'x'.repeat(4_000), `${'x'.repeat(1_000)}\ntail`])
    expect(out.every((c) => c.length <= MAX_CHUNK)).toBe(true)
  })

  test('a long line inside a block is cut the same way', () => {
    expect(chunk([['x'.repeat(4_001)]])).toEqual(['x'.repeat(4_000), 'x'])
  })

  test('Review Focus 5: a line of exactly MAX_CHUNK characters stays whole', () => {
    expect(chunk(['x'.repeat(4_000)])).toEqual(['x'.repeat(4_000)])
    expect(chunk(['a', 'x'.repeat(4_000)])).toEqual(['a', 'x'.repeat(4_000)])
  })
})
