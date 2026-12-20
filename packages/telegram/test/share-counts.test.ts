import { describe, expect, test } from 'bun:test'
import { CATALOG, t, type MsgKey } from '../src/i18n'

const KEYS: MsgKey[] = [
  'ib-take-profit-assumed', 'ib-take-profit-assumed-high', 'ib-orders-early-booked-part', 'ib-orders-early-booked-all',
  'ib-assumed-split', 'ib-assumed-split-owner', 'ib-assumed-split-emptied', 'ib-assumed-split-owner-emptied', 'sell-attributed-why-shares',
]

describe('a share count on Telegram reads "{n} sh"', () => {
  test('no English line writes a count followed by "shares"', () => {
    const offenders = Object.entries(CATALOG).filter(([, e]) => /\}\s+shares\b/.test(e.en)).map(([k]) => k)
    expect(offenders).toEqual([])
  })

  test('the nine lines say "{n} sh"', () => {
    for (const key of KEYS) expect(CATALOG[key].en).toMatch(/\{(shares|sharesBefore|left)\} sh\b/)
  })

  test('one share reads "1 sh"', () => {
    expect(t('ib-orders-early-booked-part', 'en', { shares: 1, left: 1 })).toBe(
      "Today's take-profit already has booked take-profit fills for 1 sh. Place the take-profit below only for the 1 sh that order did not sell.",
    )
  })
})
