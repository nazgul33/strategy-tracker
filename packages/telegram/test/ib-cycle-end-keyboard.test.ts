import { describe, expect, test } from 'bun:test'
import { renderIbCycleEnds } from '../src/ib'
import { t } from '../src/i18n'

const head = { name: 'Tq', ticker: 'TQQQ', seq: 1, endsOn: '2026-12-08' }

describe('renderIbCycleEnds with changed', () => {
  const book = [{ date: '2026-12-07', fills: [{ side: 'sell' as const, kind: 'quarter', shares: 10, price: 345_000n }] }]

  test('the changed line first, en and ko; without it the warning is unchanged', () => {
    expect(t('ib-cycle-ends-changed', 'en')).toBe('The run changed since the last warning. This is what ending the cycle books now:')
    expect(t('ib-cycle-ends-changed', 'ko')).toBe('앞선 안내 이후 런이 바뀌었습니다. 지금 사이클을 끝내면 다음과 같이 기록됩니다:')
    for (const lang of ['en', 'ko'] as const) {
      const plain = renderIbCycleEnds({ ...head, book }, lang)
      expect(renderIbCycleEnds({ ...head, book, changed: true }, lang)).toBe(`${t('ib-cycle-ends-changed', lang)}\n${plain}`)
      expect(renderIbCycleEnds({ ...head, book, changed: false }, lang)).toBe(plain)
    }
  })
})
