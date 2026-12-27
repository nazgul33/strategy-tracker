import { expect, test } from 'bun:test'
import { maskSecrets } from '../src/mask'

test('a secret of 8 characters or fewer is replaced whole', () => {
  expect(maskSecrets('s=short123', ['short123'])).toBe('s=....')
})

test('a short secret inside a long one does not fragment it: the longest is masked first', () => {
  expect(maskSecrets('k=ABCDEFGHIJKLMNOP', ['CDEF', 'ABCDEFGHIJKLMNOP'])).toBe('k=ABCD....MNOP')
})

test('empty, null and undefined are skipped', () => {
  expect(maskSecrets('nothing to hide', ['', null, undefined])).toBe('nothing to hide')
})
