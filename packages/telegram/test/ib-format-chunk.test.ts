import { describe, expect, test } from 'bun:test'
import { chunk, MAX_CHUNK } from '../src/ib-format'

describe('chunk and a single long line', () => {
  test('a line longer than a chunk is cut every MAX_CHUNK characters, in order, also inside a block; one of exactly MAX_CHUNK stays whole', () => {
    const out = chunk(['head', 'x'.repeat(9_000), 'tail'])
    expect(out).toEqual(['head', 'x'.repeat(4_000), 'x'.repeat(4_000), `${'x'.repeat(1_000)}\ntail`])
    expect(out.every((c) => c.length <= MAX_CHUNK)).toBe(true)
    expect(chunk([['x'.repeat(4_001)]])).toEqual(['x'.repeat(4_000), 'x'])
    expect(chunk(['x'.repeat(4_000)])).toEqual(['x'.repeat(4_000)])
    expect(chunk(['a', 'x'.repeat(4_000)])).toEqual(['a', 'x'.repeat(4_000)])
  })
})
