import { describe, expect, test } from 'bun:test'
import * as core from '@st/core'
import { CAPTURE_MIMES, MAX_IMAGE_BYTES, VISION_TIMEOUT_DETAIL, isCaptureMime } from '../src/capture-limits'

describe('capture limits', () => {
  test('the four image types, the 8 MiB cap and the time-out marker', () => {
    expect([...CAPTURE_MIMES]).toEqual(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
    expect(MAX_IMAGE_BYTES).toBe(8_388_608)
    expect(VISION_TIMEOUT_DETAIL).toBe('vision timed out')
  })

  test('isCaptureMime takes exactly the four', () => {
    for (const mime of CAPTURE_MIMES) expect(isCaptureMime(mime)).toBe(true)
    for (const mime of ['', 'image/heic', 'application/pdf', 'IMAGE/PNG', 'image/jpg']) expect(isCaptureMime(mime)).toBe(false)
  })

  test('the package root exports them', () => {
    expect(core.MAX_IMAGE_BYTES).toBe(8_388_608)
    expect(core.VISION_TIMEOUT_DETAIL).toBe('vision timed out')
    expect(core.isCaptureMime('image/gif')).toBe(true)
    expect([...core.CAPTURE_MIMES]).toEqual([...CAPTURE_MIMES])
  })
})
