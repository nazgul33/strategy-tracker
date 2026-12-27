import { describe, expect, test } from 'bun:test'
import { CATALOG } from '../src/i18n'


describe('a share count on Telegram reads "{n} sh"', () => {
  test('no English line writes a count followed by "shares"', () => {
    const offenders = Object.entries(CATALOG).filter(([, e]) => /\}\s+shares\b/.test(e.en)).map(([k]) => k)
    expect(offenders).toEqual([])
  })
})
