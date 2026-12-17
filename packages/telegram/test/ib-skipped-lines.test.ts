import { describe, test, expect } from 'bun:test'
import { t } from '../src/i18n'
import { renderIbSkipped, renderIbUnsentFinal, renderIbWaiting, type IbSkipReason } from '../src/ib'

const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }
const expected = { effectiveOn: '2026-12-07', numerator: 3, denominator: 2, ratioText: '3 : 2' }
const merge = { kind: 'merge' as const, ownerOn: '2026-12-03', providerOn: '2026-12-04', num: 2, den: 1 }
const books = { kind: 'books' as const, effectiveOn: '2026-12-03', num: 1, den: 10 }
const withParts = (reason: IbSkipReason | undefined) => ({ ...v, reason, expected, split: reason === 'split-merge' ? merge : reason === 'split-books' ? books : undefined })

const RETRY_EN = 'The app keeps trying until 15:00 New York.'
const HELD_EN = 'If they never go out today, the day is held: it does not count toward reverse mode.'
const RETRY_KO = '앱은 뉴욕 시간 15:00까지 계속 시도합니다.'
const HELD_KO = '오늘 끝내 주문이 나가지 않으면 그날은 보류되어 리버스 모드 일수에 들어가지 않습니다.'

describe('the retry and held lines of a skipped day', () => {
  test('with until, every held reason gets the retry and held lines in both languages', () => {
    for (const reason of [undefined, 'no-data', 'split-pending', 'split-expected', 'split-merge', 'split-books'] as const) {
      for (const [lang, retry, held] of [['en', RETRY_EN, HELD_EN], ['ko', RETRY_KO, HELD_KO]] as const) {
        const head = renderIbSkipped(withParts(reason), lang)
        expect(renderIbSkipped({ ...withParts(reason), until: '15:00' }, lang)).toBe(`${head} ${retry} ${held}`)
      }
    }
  })

  test('without until the head stands alone', () => {
    for (const reason of [undefined, 'no-data', 'split-pending', 'split-expected', 'split-merge', 'split-books', 'unsettled', 'no-funds'] as const) {
      expect(renderIbSkipped(withParts(reason), 'en')).not.toContain('keeps trying')
      expect(renderIbSkipped(withParts(reason), 'ko')).not.toContain('계속 시도')
    }
  })

  test('unsettled gets the retry line only; no-funds gets neither', () => {
    const head = renderIbSkipped({ ...v, reason: 'unsettled' }, 'en')
    expect(renderIbSkipped({ ...v, reason: 'unsettled', until: '12:00' }, 'en')).toBe(`${head} The app keeps trying until 12:00 New York.`)
    expect(renderIbSkipped({ ...v, reason: 'unsettled', until: '12:00' }, 'ko')).toEndWith('앱은 뉴욕 시간 12:00까지 계속 시도합니다.')
    expect(renderIbSkipped({ ...v, reason: 'no-funds', until: '15:00' }, 'en')).toBe(t('ib-skipped-no-funds', 'en', { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
    expect(renderIbSkipped({ ...v, reason: 'no-funds', until: '15:00' }, 'ko')).toBe(t('ib-skipped-no-funds', 'ko', { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
  })

  test('the changed heads say the orders are not out yet, in both languages', () => {
    for (const reason of [undefined, 'split-pending', 'split-merge', 'split-books', 'unsettled'] as const) {
      expect(renderIbSkipped(withParts(reason), 'en')).toContain('No orders yet today (2026-12-08)')
      expect(renderIbSkipped(withParts(reason), 'ko')).toContain('오늘(2026-12-08) 주문이 아직 나가지 않았습니다')
    }
    expect(renderIbSkipped(withParts(undefined), 'en')).not.toContain('skipped day')
  })

  test('the Korean split-merge text names the entered day without a particle that depends on its last digit', () => {
    for (const ownerOn of ['2026-12-03', '2026-12-10', '2026-12-09', '2026-12-16']) {
      const ko = renderIbSkipped({ ...v, reason: 'split-merge', split: { ...merge, ownerOn } }, 'ko')
      expect(ko).toContain(`${ownerOn}자로 직접 입력한`)
    }
  })

  test('the waiting message\'s head carries the retry line', () => {
    const waiting = { ...v, assumedSplits: [], assumedDays: [] }
    expect(renderIbWaiting({ ...waiting, until: '15:00' }, 'en')[0]!.split('\n')[0]).toBe(`${renderIbSkipped({ ...v, reason: 'unsettled' }, 'en')} ${RETRY_EN}`)
    expect(renderIbWaiting({ ...waiting, until: '15:00' }, 'ko')[0]!.split('\n')[0]).toEndWith(RETRY_KO)
    expect(renderIbWaiting(waiting, 'en')[0]).toBe(renderIbSkipped({ ...v, reason: 'unsettled' }, 'en'))
  })

  test('renderIbUnsentFinal names the cutoff and the close', () => {
    const f = { name: 'Soxl', ticker: 'SOXL', date: '2026-12-24', until: '12:00', close: '13:00' }
    expect(renderIbUnsentFinal(f, 'en')).toBe(
      'Soxl  SOXL — Today\'s orders (2026-12-24) were not sent, and the app has stopped trying (12:00 New York). The day is held: it does not count toward reverse mode. Once the run is unblocked before 13:00, "Resend to Telegram" on the run\'s page still sends them.',
    )
    expect(renderIbUnsentFinal(f, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-24) 주문을 보내지 못했고, 앱은 시도를 멈췄습니다(뉴욕 시간 12:00). 그날은 보류되어 리버스 모드 일수에 들어가지 않습니다. 13:00 전에 막힌 것이 풀리면 런 페이지의 "텔레그램으로 다시 보내기"로 보낼 수 있습니다.',
    )
  })

  test('calendar-gone-sent in both languages', () => {
    expect(t('calendar-gone-sent', 'en', { list: '#3 Ib' })).toBe('The orders of #3 Ib that had not gone out yet today were sent.')
    expect(t('calendar-gone-sent', 'ko', { list: '#3 Ib' })).toBe('오늘 아직 나가지 않았던 #3 Ib의 주문을 보냈습니다.')
  })
})
