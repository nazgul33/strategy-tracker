import { describe, test, expect } from 'bun:test'
import { parseVrCreate, VrBadInput } from '../src/domain/vr/runs'

const BASE = { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 }
const parse = (over: Record<string, unknown>) => parseVrCreate({ ...BASE, ...over }, 700, '2026-11-02')

describe('parseVrCreate ticker length', () => {
  test('the 16-character limit counts the trimmed ticker', () => {
    expect(parse({ ticker: ' ABCDEFGHIJKLMNOP' }).ticker).toBe('ABCDEFGHIJKLMNOP')
    expect(parse({ ticker: 'abcdefghijklmnop  ' }).ticker).toBe('ABCDEFGHIJKLMNOP')
    expect(() => parse({ ticker: ' ABCDEFGHIJKLMNOPQ ' })).toThrow(VrBadInput)
  })

  test('a blank ticker is invalid', () => {
    expect(() => parse({ ticker: '   ' })).toThrow(VrBadInput)
  })
})
