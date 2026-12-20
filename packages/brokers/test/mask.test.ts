import { expect, test } from 'bun:test'
import { maskSecrets } from '../src/mask'

test('long secrets are masked by maskKey', () => {
  const out = maskSecrets('key ABCDEFGHIJKLMNOP token T0K3N-1234567890-XYZ', ['ABCDEFGHIJKLMNOP', 'T0K3N-1234567890-XYZ'])
  expect(out).not.toContain('ABCDEFGHIJKLMNOP')
  expect(out).not.toContain('T0K3N-1234567890-XYZ')
  expect(out).toContain('ABCD....MNOP')
})

test('a secret of 8 characters or fewer is replaced whole', () => {
  expect(maskSecrets('s=short123', ['short123'])).toBe('s=....')
})

test('a short secret inside a long one does not fragment it: the longest is masked first', () => {
  expect(maskSecrets('k=ABCDEFGHIJKLMNOP', ['CDEF', 'ABCDEFGHIJKLMNOP'])).toBe('k=ABCD....MNOP')
})

test('empty, null and undefined are skipped', () => {
  expect(maskSecrets('nothing to hide', ['', null, undefined])).toBe('nothing to hide')
})
