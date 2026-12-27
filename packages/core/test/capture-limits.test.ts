import { describe, expect, test } from 'bun:test'
import { CAPTURE_MIMES, isCaptureMime } from '../src/capture-limits'

describe('capture limits', () => {
  test('isCaptureMime takes exactly the four', () => {
    for (const mime of CAPTURE_MIMES) expect(isCaptureMime(mime)).toBe(true)
    for (const mime of ['', 'image/heic', 'application/pdf', 'IMAGE/PNG', 'image/jpg']) expect(isCaptureMime(mime)).toBe(false)
  })
})
