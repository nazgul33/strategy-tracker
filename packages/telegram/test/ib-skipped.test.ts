import { describe, test, expect } from 'bun:test'
import { t } from '../src/i18n'
import { renderIbSkipped, renderIbUnsentFinal, renderIbWaiting, type IbSkipReason } from '../src/ib'

const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }
const expected = { effectiveOn: '2026-12-07', numerator: 3, denominator: 2, ratioText: '3 : 2' }
const merge = { kind: 'merge' as const, ownerOn: '2026-12-03', providerOn: '2026-12-04', num: 2, den: 1 }
const books = { kind: 'books' as const, effectiveOn: '2026-12-03', num: 1, den: 10 }
const withParts = (reason: IbSkipReason | undefined) => ({ ...v, reason, expected, split: reason === 'split-merge' ? merge : reason === 'split-books' ? books : undefined })
const closeHead = (lang: 'en' | 'ko') => t('ib-skipped-unsettled-close', lang, { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', day: '2026-12-07' })
const RETRY_EN = 'The app keeps trying until 15:00 New York.'
const HELD_EN = 'If they never go out today, the day is held: it does not count toward reverse mode.'
const RETRY_KO = '앱은 뉴욕 시간 15:00까지 계속 시도합니다.'
const HELD_KO = '오늘 끝내 주문이 나가지 않으면 그날은 보류되어 리버스 모드 일수에 들어가지 않습니다.'

describe('renderIbSkipped', () => {
  test('a day with no price of today says so, with the retry and held lines of a day with no data', () => {
    const view = { ...v, reason: 'no-price' as const, until: '15:00' }
    expect(renderIbSkipped(view, 'en'))
      .toBe(`Soxl  SOXL — No orders yet today (2026-12-08): there is no price of today for this ticker. ${RETRY_EN} ${HELD_EN}`)
    expect(renderIbSkipped(view, 'ko'))
      .toBe(`Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 이 티커의 오늘 가격이 없습니다. ${RETRY_KO} ${HELD_KO}`)
  })

  test('says there are no orders today and why; the no-funds skip says to close the run and start a new one', () => {
    const out = renderIbSkipped(v, 'en')
    expect(out).toContain('Soxl  SOXL')
    expect(out).toContain('No orders')
    expect(out).toContain('2026-12-08')
    expect(out).toContain('last close')
    expect(renderIbSkipped(v, 'ko')).not.toBe(out)
    expect(renderIbSkipped({ ...v, reason: 'no-funds' }, 'en')).toContain('cash')
    expect(renderIbSkipped({ ...v, reason: 'no-funds' }, 'en')).toContain('Close this run and start a new one.')
    expect(renderIbSkipped({ ...v, reason: 'no-funds' }, 'ko')).toContain('이 런을 종료하고 새 런을 시작하세요.')
  })

  test('each reason the plan waits for has its own line in both languages, with the days and ratio it names', () => {
    const rows = [
      [{ ...v, reason: 'unsettled' },
        'Soxl  SOXL — No orders yet today (2026-12-08): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle; its orders then go out.',
        'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 그 전에 체결 여부를 가정하고 있는 날이나 가정한 분할이 아직 확정되지 않았습니다. 런 페이지에서 확정하면 다음 사이클이 시작되고 그 주문이 나갑니다.'],
      [{ ...v, reason: 'split-pending' },
        'Soxl  SOXL — No orders yet today (2026-12-08): the provider reports a split, but the price history could not be refreshed. The orders go out by themselves once the split is recorded.',
        'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 가격 제공처가 분할을 보고했지만 저장된 가격을 새로 받지 못했습니다. 분할이 기록되면 주문이 자동으로 나갑니다.'],
      [{ ...v, reason: 'split-expected', expected },
        'Soxl (SOXL): the split calendar lists 3-for-2 for 2026-12-07 and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split, and at once when you dismiss the calendar entry on the run\'s page (if it is wrong), enter the split or fix shares and price there.',
        'Soxl (SOXL): 분할 일정에 2026-12-07에 3대 2 분할이 올라 있지만 가격 제공처가 아직 보고하지 않아 주문을 아직 보내지 않았습니다. 가격 제공처가 분할을 보고하면 주문이 자동으로 나가고, 런 페이지에서 (일정이 잘못되었다면) 그 항목을 무시하거나 분할을 입력하거나 수량과 가격을 수정하면 바로 나갑니다.'],
      [{ ...v, reason: 'split-merge', split: merge },
        'Soxl  SOXL — No orders yet today (2026-12-08): the 2-for-1 split you entered for 2026-12-03 and the provider\'s of 2026-12-04 may be the same split, and both count now. Decide on the run\'s page; the orders go out as soon as you do.',
        'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 2026-12-03자로 직접 입력한 2대 1 분할과 가격 제공처의 2026-12-04 분할이 같은 분할일 수 있는데 지금은 둘 다 반영됩니다. 런 페이지에서 정하세요. 정하면 주문이 바로 나갑니다.'],
      [{ ...v, reason: 'split-books', split: books },
        'Soxl  SOXL — No orders yet today (2026-12-08): the assumed 1-for-10 split of 2026-12-03 leaves the run\'s books below zero. Answer it on the run\'s page: fix shares and price, or no split; the orders go out as soon as you do.',
        'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 2026-12-03의 1대 10 분할을 가정하면 장부가 0 아래로 내려갑니다. 런 페이지에서 답하세요: 수량과 가격 수정, 또는 분할 없음. 답하면 주문이 바로 나갑니다.'],
    ] as const
    // Every reason but `unsettled` is held by the job, so its line says so also without the retry line.
    const held = (reason: IbSkipReason, line: string) => (reason === 'unsettled' ? '' : ` ${line}`)
    expect(rows.map(([view]) => [view.reason, renderIbSkipped(view, 'en'), renderIbSkipped(view, 'ko')]))
      .toEqual(rows.map(([view, en, ko]) => [view.reason, `${en}${held(view.reason, HELD_EN)}`, `${ko}${held(view.reason, HELD_KO)}`]))
  })

  test('an expected split whose ratio could not be read is worded with the calendar\'s own text', () => {
    const expected = { effectiveOn: '2026-12-07', numerator: null, denominator: null, ratioText: 'two for one' }
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'en')).toContain('lists a split ("two for one") for 2026-12-07 and')
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'ko')).toContain('2026-12-07에 "two for one" 분할이 올라 있지만')
  })

  test('a split reason without its calendar entry or split line, or with the other kind of line, is a mistake of the caller', () => {
    expect(() => renderIbSkipped({ ...v, reason: 'split-expected' }, 'en')).toThrow()
    expect(() => renderIbSkipped({ ...v, reason: 'split-merge' }, 'en')).toThrow()
    expect(() => renderIbSkipped({ ...v, reason: 'split-books' }, 'en')).toThrow()
    expect(() => renderIbSkipped({ ...v, reason: 'split-merge', split: books }, 'en')).toThrow()
    expect(() => renderIbSkipped({ ...v, reason: 'split-books', split: merge }, 'en')).toThrow()
  })

  test('a wait for a close names that day, in the skip and the waiting message, and closeDay is read for the reason unsettled only', () => {
    expect(closeHead('en')).toBe(
      'Soxl  SOXL — No orders yet today (2026-12-08): the cycle looks finished, but the close of 2026-12-07 is not stored yet. "Edit and book" on the run page can settle that day now; "Filled as assumed" can once its close is stored. The next cycle\'s orders go out once the day is settled or its close is stored.',
    )
    expect(closeHead('ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 2026-12-07 종가가 아직 저장되지 않았습니다. 런 페이지의 "수정 후 기록"으로 그날을 지금 확정할 수 있고, "가정대로 체결"은 종가가 저장된 뒤에 사용할 수 있습니다. 다음 사이클의 주문은 그날이 확정되거나 종가가 저장되면 나갑니다.',
    )
    for (const lang of ['en', 'ko'] as const) {
      expect(renderIbWaiting({ ...v, assumedSplits: [], assumedDays: [], closeDay: '2026-12-07' }, lang)[0]).toBe(closeHead(lang))
      const retry = t('ib-skipped-retry', lang, { until: '15:00' })
      expect(renderIbWaiting({ ...v, assumedSplits: [], assumedDays: [], closeDay: '2026-12-07', until: '15:00' }, lang)[0]!.split('\n')[0]).toBe(`${closeHead(lang)} ${retry}`)
      expect(renderIbSkipped({ ...v, reason: 'unsettled', closeDay: '2026-12-07', until: '15:00' }, lang)).toBe(`${closeHead(lang)} ${retry}`)
    }
    expect(renderIbSkipped({ ...v, reason: 'no-funds', closeDay: '2026-12-07' }, 'en')).toBe(t('ib-skipped-no-funds', 'en', { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
  })

  test('without until (from the cutoff on) every held reason still says the day is held; unsettled and no-funds get their head alone', () => {
    for (const reason of [undefined, 'no-data', 'no-price', 'split-pending', 'split-expected', 'split-merge', 'split-books'] as const) {
      for (const [lang, held] of [['en', HELD_EN], ['ko', HELD_KO]] as const) {
        const text = renderIbSkipped(withParts(reason), lang)
        expect(text).toEndWith(` ${held}`)
        expect(text).not.toContain(t('ib-skipped-retry', lang, { until: '15:00' }).split('15:00')[0]!)
      }
    }
    expect(renderIbSkipped({ ...v, reason: 'no-price' }, 'en')).toBe(`Soxl  SOXL — No orders yet today (2026-12-08): there is no price of today for this ticker. ${HELD_EN}`)
    for (const reason of ['unsettled', 'no-funds'] as const) expect(renderIbSkipped({ ...v, reason }, 'en')).toBe(t(`ib-skipped-${reason}`, 'en', { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
  })

  test('with until, every held reason gets the retry and held lines; unsettled the retry line only, no-funds neither', () => {
    for (const reason of [undefined, 'no-data', 'split-pending', 'split-expected', 'split-merge', 'split-books'] as const) {
      for (const [lang, retry, held] of [['en', RETRY_EN, HELD_EN], ['ko', RETRY_KO, HELD_KO]] as const) {
        const head = renderIbSkipped(withParts(reason), lang).slice(0, -(held.length + 1))
        expect(renderIbSkipped({ ...withParts(reason), until: '15:00' }, lang)).toBe(`${head} ${retry} ${held}`)
      }
    }
    const unsettled = renderIbSkipped({ ...v, reason: 'unsettled' }, 'en')
    expect(renderIbSkipped({ ...v, reason: 'unsettled', until: '12:00' }, 'en')).toBe(`${unsettled} The app keeps trying until 12:00 New York.`)
    expect(renderIbSkipped({ ...v, reason: 'unsettled', until: '12:00' }, 'ko')).toEndWith('앱은 뉴욕 시간 12:00까지 계속 시도합니다.')
    expect(renderIbSkipped({ ...v, reason: 'no-funds', until: '15:00' }, 'en')).toBe(t('ib-skipped-no-funds', 'en', { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
    expect(renderIbSkipped({ ...v, reason: 'no-funds', until: '15:00' }, 'ko')).toBe(t('ib-skipped-no-funds', 'ko', { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
  })

  test('renderIbUnsentFinal names the cutoff and the close', () => {
    const f = { name: 'Soxl', ticker: 'SOXL', date: '2026-12-24', until: '12:00', close: '13:00' }
    expect(renderIbUnsentFinal(f, 'en')).toBe(
      'Soxl  SOXL — Today\'s orders (2026-12-24) were not sent, and the app has stopped trying (12:00 New York). The day is held: it does not count toward reverse mode. If you clear what blocks the run before 13:00 (a settle, for example), the orders go out then; otherwise none go out today.',
    )
    expect(renderIbUnsentFinal(f, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-24) 주문을 보내지 못했고, 앱은 시도를 멈췄습니다(뉴욕 시간 12:00). 그날은 보류되어 리버스 모드 일수에 들어가지 않습니다. 13:00 전에 막힌 것을 풀면(예: 정산) 그때 주문을 보냅니다. 그러지 않으면 오늘은 주문을 보내지 않습니다.',
    )
  })

  test('a voided day that may be fixed again says its first list was voided and what the new one waits for, never that no orders went yet', () => {
    const lead = { en: 'The first list of today (2026-12-08) went out and was voided. The new list waits:', ko: '오늘(2026-12-08) 처음 보낸 주문 목록은 무효가 되었습니다. 새 목록이 기다리는 이유:' }
    const first = { en: 'No orders yet today (2026-12-08):', ko: '오늘(2026-12-08) 주문이 아직 나가지 않았습니다:' }
    const views = [
      withParts('no-data'), withParts('split-pending'), withParts('split-merge'), withParts('split-books'), withParts('unsettled'),
      { ...withParts('unsettled'), closeDay: '2026-12-07' },
    ]
    for (const view of views) {
      for (const lang of ['en', 'ko'] as const) {
        const plain = renderIbSkipped(view, lang)
        expect(plain).toContain(first[lang])
        expect(renderIbSkipped({ ...view, again: true }, lang)).toBe(plain.replace(first[lang], lead[lang]))
      }
    }
    for (const lang of ['en', 'ko'] as const) {
      expect(renderIbWaiting({ ...v, assumedSplits: [], assumedDays: [], again: true }, lang)[0]).toStartWith(`Soxl  SOXL — ${lead[lang]}`)
    }
  })

  test('a voided day waiting on the split calendar says the new list waits, not that no orders were sent', () => {
    const view = { ...withParts('split-expected'), again: true }
    expect(renderIbSkipped(view, 'en')).toBe(
      `Soxl (SOXL): the first list of today went out and was voided. The new list waits: the split calendar lists 3-for-2 for 2026-12-07 and the price provider has not reported it. It goes out by itself once the provider reports the split, and at once when you dismiss the calendar entry on the run's page (if it is wrong), enter the split or fix shares and price there. ${HELD_EN}`,
    )
    expect(renderIbSkipped(view, 'ko')).toBe(
      `Soxl (SOXL): 오늘 처음 보낸 주문 목록은 무효가 되었습니다. 새 목록이 기다리는 이유: 분할 일정에 2026-12-07에 3대 2 분할이 올라 있지만 가격 제공처가 아직 보고하지 않았습니다. 가격 제공처가 분할을 보고하면 새 목록이 자동으로 나가고, 런 페이지에서 (일정이 잘못되었다면) 그 항목을 무시하거나 분할을 입력하거나 수량과 가격을 수정하면 바로 나갑니다. ${HELD_KO}`,
    )
  })
})
