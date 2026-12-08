import { describe, expect, test } from 'bun:test'
import { renderIbCycleEnds } from '../src/ib'
import { t } from '../src/i18n'

const head = { name: 'Tq', ticker: 'TQQQ', seq: 2, endsOn: '2026-12-08' }
const lines = (v: Parameters<typeof renderIbCycleEnds>[0], lang: 'en' | 'ko') => renderIbCycleEnds(v, lang).split('\n')

describe('the same-day line of the cycle-end warning', () => {
  test('texts, en and ko', () => {
    expect(t('ib-cycle-ends-same-day', 'en', { date: '2026-12-07', seq: 2 })).toBe(
      'Book every other fill of 2026-12-07 before you confirm: once cycle 2 has ended, no fill of 2026-12-07 or earlier can be added.',
    )
    expect(t('ib-cycle-ends-same-day', 'ko', { date: '2026-12-07', seq: 2 })).toBe(
      '확인하기 전에 2026-12-07의 다른 체결을 모두 먼저 기록하세요. 2번째 사이클이 끝나면 2026-12-07 또는 그 이전 날짜의 체결은 추가할 수 없습니다.',
    )
  })

  test('it sits before the ask and names the trading day before the end: across a weekend and across a holiday', () => {
    for (const [endsOn, day] of [['2026-12-08', '2026-12-07'], ['2026-12-14', '2026-12-11'], ['2026-11-27', '2026-11-25']] as const) {
      for (const lang of ['en', 'ko'] as const) {
        const out = lines({ ...head, endsOn, book: [] }, lang)
        expect(out.slice(-2)).toEqual([t('ib-cycle-ends-same-day', lang, { date: day, seq: 2 }), t('ib-cycle-ends-ask', lang)])
        expect(out).toHaveLength(3)
      }
    }
  })
})

describe('the leaves line of the cycle-end warning', () => {
  test('texts, en and ko', () => {
    expect(t('ib-cycle-ends-leaves', 'en', { dates: '2026-12-10, 2026-12-11', seq: 2 })).toBe(
      'Orders were sent for 2026-12-10, 2026-12-11 for cycle 2, which ends before then. Once it has ended, book what filled on those days with "Edit and book" on the run page.',
    )
    expect(t('ib-cycle-ends-leaves', 'ko', { dates: '2026-12-10, 2026-12-11', seq: 2 })).toBe(
      '2026-12-10, 2026-12-11에 보낸 주문은 그 전에 끝나는 2번째 사이클의 주문입니다. 사이클이 끝난 뒤 런 페이지의 "수정 후 기록"으로 그날 체결된 것을 기록하세요.',
    )
  })

  test('only with leaves: after the books, before the same-day line', () => {
    const book = [{ date: '2026-12-07', fills: [] }]
    for (const lang of ['en', 'ko'] as const) {
      const leaves = ['2026-12-10', '2026-12-11']
      expect(lines({ ...head, book, leaves }, lang).slice(1)).toEqual([
        t('ib-cycle-ends-books', lang),
        t('ib-cycle-ends-day-none', lang, { date: '2026-12-07' }),
        t('ib-cycle-ends-leaves', lang, { dates: '2026-12-10, 2026-12-11', seq: 2 }),
        t('ib-cycle-ends-same-day', lang, { date: '2026-12-07', seq: 2 }),
        t('ib-cycle-ends-ask', lang),
      ])
      for (const none of [undefined, []]) {
        expect(lines({ ...head, book, leaves: none }, lang)).toHaveLength(5)
      }
    }
  })
})
