import { describe, test, expect } from 'bun:test'
import { t } from '../src/i18n'
import { renderIbSkipped, renderIbWaiting } from '../src/ib'

const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }
const waiting = { ...v, assumedSplits: [], assumedDays: [] }
const head = (lang: 'en' | 'ko') => t('ib-skipped-unsettled-close', lang, { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', day: '2026-12-07' })

describe('a wait for a close', () => {
  test('renderIbWaiting with closeDay uses ib-skipped-unsettled-close in both languages', () => {
    expect(head('en')).toBe(
      'Soxl  SOXL — No orders yet today (2026-12-08): the cycle looks finished, but the close of 2026-12-07 is not stored yet, so that day cannot be settled now. Once its close is stored, settle it on the run page to start the next cycle; its orders then go out.',
    )
    expect(head('ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 2026-12-07 종가가 아직 저장되지 않아 그날은 지금 확정할 수 없습니다. 종가가 저장되면 런 페이지에서 확정하세요. 그러면 다음 사이클이 시작되고 그 주문이 나갑니다.',
    )
    for (const lang of ['en', 'ko'] as const) {
      expect(renderIbWaiting({ ...waiting, closeDay: '2026-12-07' }, lang)[0]).toBe(head(lang))
      const retry = t('ib-skipped-retry', lang, { until: '15:00' })
      expect(renderIbWaiting({ ...waiting, closeDay: '2026-12-07', until: '15:00' }, lang)[0]!.split('\n')[0]).toBe(`${head(lang)} ${retry}`)
      expect(renderIbSkipped({ ...v, reason: 'unsettled', closeDay: '2026-12-07', until: '15:00' }, lang)).toBe(`${head(lang)} ${retry}`)
    }
  })

  test('without closeDay the unsettled head stays', () => {
    for (const lang of ['en', 'ko'] as const) {
      expect(renderIbWaiting(waiting, lang)[0]).toBe(t('ib-skipped-unsettled', lang, { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
    }
  })

  test('a closeDay is read for the reason unsettled only', () => {
    expect(renderIbSkipped({ ...v, reason: 'no-funds', closeDay: '2026-12-07' }, 'en')).toBe(t('ib-skipped-no-funds', 'en', { name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }))
  })
})
