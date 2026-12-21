import { expect, test } from 'bun:test'
import { accountNumberMatches } from '../src/meritz/account-match'

test('10 digits match acno plus asno, 8 digits match acno, anything else is a mismatch', () => {
  expect(accountNumberMatches('1234567801', '12345678', '01')).toBe(true)
  expect(accountNumberMatches('12345678', '12345678', '01')).toBe(true)
  expect(accountNumberMatches('9999999901', '12345678', '01')).toBe(false)
  expect(accountNumberMatches('1234567802', '12345678', '01')).toBe(false)
  expect(accountNumberMatches('99999999', '12345678', '01')).toBe(false)
  expect(accountNumberMatches('123456', '12345678', '01')).toBe(false)
  expect(accountNumberMatches('123456780101', '12345678', '01')).toBe(false)
  expect(accountNumberMatches('1234567801', '', '')).toBe(false)
  expect(accountNumberMatches('', '', '')).toBe(false)
})

test('spaces and hyphens do not matter', () => {
  expect(accountNumberMatches('12345678-01', ' 12345678', '01 ')).toBe(true)
})
