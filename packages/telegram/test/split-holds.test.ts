import { describe, expect, test } from 'bun:test'
import { renderSplitHoldAnswer } from '../src/split-holds'
import { buildSplitHoldKeyboard, buildSplitHoldNoneKeyboard } from '../src/bot'

const base = { strategy: 'MR' as const, runId: 7, name: 'soxl-mr', ticker: 'SOXL', effectiveOn: '2027-03-14', numerator: 1, denominator: 10 }

describe('the split hold keyboards', () => {
  test('one row, Confirm (with the cash in lieu it shows) and No split, and the data stays under 64 bytes; only No split without a ratio', () => {
    const kb = buildSplitHoldKeyboard(7, '2027-03-15', 2500, 4, { confirm: 'Confirm', none: 'No split' })
    expect(kb).toEqual({ inline_keyboard: [[{ text: 'Confirm', callback_data: 'sp:c:7:2027-03-15:2500:4' }, { text: 'No split', callback_data: 'sp:n:7:2027-03-15' }]] })
    const long = buildSplitHoldKeyboard(2_000_000_000, '2027-03-15', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, { confirm: 'a', none: 'b' })
    for (const b of long.inline_keyboard[0]!) expect(Buffer.byteLength(b.callback_data)).toBeLessThan(64)
    expect(buildSplitHoldNoneKeyboard(7, '2027-03-15', 'No split')).toEqual({ inline_keyboard: [[{ text: 'No split', callback_data: 'sp:n:7:2027-03-15' }]] })
  })
})

describe('the other split hold texts', () => {
  const answer = { ...base, kind: 'confirmed' as const, sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 2500 }

  test('the stored answer: figures for confirmed and edited, "no split" for none', () => {
    expect(renderSplitHoldAnswer(answer, 'en')).toBe('MR run #7 "soxl-mr": SOXL 1-for-10 on 2027-03-14 answered. Shares after: 4 (from 45), cash in lieu $25.00.')
    expect(renderSplitHoldAnswer({ ...answer, kind: 'edited', sharesAfter: 3 }, 'en')).toContain('Shares after: 3 (from 45)')
    expect(renderSplitHoldAnswer({ ...answer, kind: 'none', sharesAfter: null, cashInLieuCents: 0 }, 'en'))
      .toBe('MR run #7 "soxl-mr": SOXL 1-for-10 on 2027-03-14 answered: no split. The run goes on as it was.')
    expect(renderSplitHoldAnswer(answer, 'ko')).toContain('$25.00')
  })
})

describe('a hold with no ratio', () => {
  const none = { ...base, numerator: null, denominator: null }

  test('the answers say the ratio is unknown instead of ?-for-?; only a confirmed or edited answer needs one', () => {
    expect(renderSplitHoldAnswer({ ...none, kind: 'none', sharesBefore: 45, sharesAfter: null, cashInLieuCents: 0 }, 'en'))
      .toBe('MR run #7 "soxl-mr": the split of SOXL on 2027-03-14 (ratio unknown) answered: no split. The run goes on as it was.')
    for (const lang of ['en', 'ko'] as const) {
      expect(renderSplitHoldAnswer({ ...none, kind: 'none', sharesBefore: 45, sharesAfter: null, cashInLieuCents: 0 }, lang)).not.toMatch(/\?|\{/)
    }

    // an auto answer says the run answered by itself; a readable one reads like any other answer
    const auto = { ...none, kind: 'auto' as const, sharesBefore: 0, sharesAfter: 0, cashInLieuCents: 0 }
    expect(renderSplitHoldAnswer(auto, 'en')).toBe('MR run #7 "soxl-mr": the split of SOXL on 2027-03-14 (ratio unknown) was answered by itself: the run held no shares.')
    const ko = renderSplitHoldAnswer(auto, 'ko')
    for (const part of ['MR 런 #7 "soxl-mr"', 'SOXL', '2027-03-14', '비율을 알 수 없음', '자동']) expect(ko).toContain(part)
    expect(ko).not.toMatch(/[{?]/)
    expect(renderSplitHoldAnswer({ ...auto, ...base }, 'en')).toBe('MR run #7 "soxl-mr": SOXL 1-for-10 on 2027-03-14 answered. Shares after: 0 (from 0), cash in lieu $0.00.')

    expect(() => renderSplitHoldAnswer({ ...none, kind: 'confirmed', sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 0 }, 'en')).toThrow()
  })
})
