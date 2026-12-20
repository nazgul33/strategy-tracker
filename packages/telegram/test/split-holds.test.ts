import { describe, expect, test } from 'bun:test'
import { CATALOG, type MsgKey } from '../src/i18n'
import {
  renderSplitHoldAnswer, renderSplitHoldAutoLine, renderSplitHoldDigestLine, renderSplitHoldNoRatioQuestion, renderSplitHoldQuestion, renderSplitHoldStatusLine,
} from '../src/split-holds'
import { buildSplitHoldKeyboard, buildSplitHoldNoneKeyboard } from '../src/bot'

const base = { strategy: 'MR' as const, runId: 7, name: 'soxl-mr', ticker: 'SOXL', effectiveOn: '2027-03-14', numerator: 1, denominator: 10 }
const question = { ...base, source: 'calendar' as const, sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 2500 }

describe('renderSplitHoldQuestion', () => {
  test('1-for-10 on the calendar, with cash in lieu of $25.00', () => {
    expect(renderSplitHoldQuestion(question, 'en')).toBe([
      'SOXL 1-for-10 on 2027-03-14 (Nasdaq calendar)',
      'MR run #7 "soxl-mr" is held until you answer.',
      'Shares after: 4 (from 45)   Cash in lieu: $25.00   (estimated)',
      "To edit the figures, open the run's page.",
    ].join('\n'))
  })

  test('the Korean text carries the same figures', () => {
    const ko = renderSplitHoldQuestion(question, 'ko')
    for (const part of ['SOXL', '1대 10', '2027-03-14', 'MR', '#7', '"soxl-mr"', '4', '45', '$25.00']) expect(ko).toContain(part)
    expect(ko).not.toContain('{')
  })

  test('the source names the provider, a VR run, and cash in lieu below a dollar', () => {
    const text = renderSplitHoldQuestion({ ...question, strategy: 'VR', source: 'provider', cashInLieuCents: 5 }, 'en')
    expect(text.split('\n')[0]).toBe('SOXL 1-for-10 on 2027-03-14 (provider)')
    expect(text).toContain('VR run #7')
    expect(text).toContain('Cash in lieu: $0.05')
    expect(renderSplitHoldQuestion({ ...question, source: 'owner' }, 'en').split('\n')[0]).toBe('SOXL 1-for-10 on 2027-03-14 (entered by hand)')
  })
})

describe('buildSplitHoldKeyboard', () => {
  test('one row, Confirm (with the cash in lieu it shows) and No split, and the data stays under 64 bytes', () => {
    const kb = buildSplitHoldKeyboard(7, '2027-03-15', 2500, { confirm: 'Confirm', none: 'No split' })
    expect(kb).toEqual({ inline_keyboard: [[{ text: 'Confirm', callback_data: 'sp:c:7:2027-03-15:2500' }, { text: 'No split', callback_data: 'sp:n:7:2027-03-15' }]] })
    const long = buildSplitHoldKeyboard(2_000_000_000, '2027-03-15', Number.MAX_SAFE_INTEGER, { confirm: 'a', none: 'b' })
    for (const b of long.inline_keyboard[0]!) expect(Buffer.byteLength(b.callback_data)).toBeLessThan(64)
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

  test('the digest line, the auto line and the status line', () => {
    expect(renderSplitHoldDigestLine(base, 'en')).toBe('MR run #7 "soxl-mr" (SOXL) is held for the split of 2027-03-14 (1-for-10). Answer on Telegram or the run\'s page.')
    expect(renderSplitHoldAutoLine(base, 'en')).toBe('MR run #7 "soxl-mr" held no shares on the split of SOXL on 2027-03-14 (1-for-10), so it was answered by itself.')
    expect(renderSplitHoldStatusLine(base, 'en')).toBe('MR run #7 "soxl-mr" (SOXL): held for the split of 2027-03-14.')
    for (const render of [renderSplitHoldDigestLine, renderSplitHoldAutoLine, renderSplitHoldStatusLine]) expect(render(base, 'ko')).not.toContain('{')
  })

  test('the reply keys exist in both languages', () => {
    for (const key of ['split-hold-already', 'split-hold-stale', 'split-hold-fills-after', 'split-hold-failed', 'split-hold-btn-confirm', 'split-hold-btn-none'] satisfies MsgKey[]) {
      expect(CATALOG[key]?.en.length).toBeGreaterThan(0)
      expect(CATALOG[key]?.ko.length).toBeGreaterThan(0)
    }
  })
})

describe('a hold with no ratio', () => {
  const none = { ...base, numerator: null, denominator: null }

  test('the question: the ratio is unknown, answer on the run\'s page or say no split, then the run it is about', () => {
    expect(renderSplitHoldNoRatioQuestion(none, 'en')).toBe([
      "A split of SOXL is listed for 2027-03-14, ratio unknown. Answer it on the run's page, or say there was no split.",
      'MR run #7 "soxl-mr" is held until you answer.',
    ].join('\n'))
    expect(renderSplitHoldNoRatioQuestion({ ...none, strategy: 'VR', runId: 9, name: 'other' }, 'en').split('\n')[1]).toBe('VR run #9 "other" is held until you answer.')
    const ko = renderSplitHoldNoRatioQuestion(none, 'ko')
    for (const part of ['SOXL', '2027-03-14', '비율', 'MR 런 #7 "soxl-mr"은(는) 답할 때까지 보류됩니다.']) expect(ko).toContain(part)
    expect(ko).not.toContain('{')
  })

  test('only the No split button', () => {
    expect(buildSplitHoldNoneKeyboard(7, '2027-03-15', 'No split')).toEqual({ inline_keyboard: [[{ text: 'No split', callback_data: 'sp:n:7:2027-03-15' }]] })
  })

  test('the lines say the ratio is unknown instead of ?-for-?', () => {
    expect(renderSplitHoldDigestLine(none, 'en')).toBe('MR run #7 "soxl-mr" (SOXL) is held for the split of 2027-03-14 (ratio unknown). Answer on Telegram or the run\'s page.')
    expect(renderSplitHoldAutoLine(none, 'en')).toBe('MR run #7 "soxl-mr" held no shares on the split of SOXL on 2027-03-14 (ratio unknown), so it was answered by itself.')
    expect(renderSplitHoldAnswer({ ...none, kind: 'none', sharesBefore: 45, sharesAfter: null, cashInLieuCents: 0 }, 'en'))
      .toBe('MR run #7 "soxl-mr": the split of SOXL on 2027-03-14 (ratio unknown) answered: no split. The run goes on as it was.')
    for (const lang of ['en', 'ko'] as const) {
      for (const text of [renderSplitHoldDigestLine(none, lang), renderSplitHoldAutoLine(none, lang), renderSplitHoldAnswer({ ...none, kind: 'none', sharesBefore: 45, sharesAfter: null, cashInLieuCents: 0 }, lang)]) {
        expect(text).not.toMatch(/\?|\{/)
      }
    }
  })

  test('an auto answer with no ratio says the run answered by itself, in both languages; a readable auto answer is unchanged', () => {
    const auto = { ...none, kind: 'auto' as const, sharesBefore: 0, sharesAfter: 0, cashInLieuCents: 0 }
    expect(renderSplitHoldAnswer(auto, 'en')).toBe('MR run #7 "soxl-mr": the split of SOXL on 2027-03-14 (ratio unknown) was answered by itself: the run held no shares.')
    const ko = renderSplitHoldAnswer(auto, 'ko')
    for (const part of ['MR 런 #7 "soxl-mr"', 'SOXL', '2027-03-14', '비율을 알 수 없음', '자동']) expect(ko).toContain(part)
    expect(ko).not.toMatch(/[{?]/)
    expect(renderSplitHoldAnswer({ ...auto, ...base }, 'en')).toBe('MR run #7 "soxl-mr": SOXL 1-for-10 on 2027-03-14 answered. Shares after: 0 (from 0), cash in lieu $0.00.')
  })

  test('only a confirmed or edited answer needs a ratio', () => {
    expect(() => renderSplitHoldAnswer({ ...none, kind: 'confirmed', sharesBefore: 45, sharesAfter: 4, cashInLieuCents: 0 }, 'en')).toThrow()
  })

  test('a readable ratio still reads as before in the digest and answer lines', () => {
    expect(renderSplitHoldDigestLine(base, 'ko')).toContain('(1대 10)')
  })
})
