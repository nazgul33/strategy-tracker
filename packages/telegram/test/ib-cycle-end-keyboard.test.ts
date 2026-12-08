import { describe, expect, test } from 'bun:test'
import { buildIbCycleEndKeyboard } from '../src/bot'
import { renderIbCycleEnds } from '../src/ib'
import { t } from '../src/i18n'

const head = { name: 'Tq', ticker: 'TQQQ', seq: 1, endsOn: '2026-12-08' }
const labels = { confirm: 'c', cancel: 'x' }
const bytes = (data: string) => new TextEncoder().encode(data).length

describe('buildIbCycleEndKeyboard with the warning\'s token', () => {
  test('Confirm data with a token for the largest run id fits 40 bytes, ib:fc: and ib:sc: alike; Cancel stays ib:x:<runId>', () => {
    for (const prefix of ['ib:fc', 'ib:sc']) {
      const data = `${prefix}:2147483647:2026-12-07:0123456789ab`
      const [[confirm, cancel]] = buildIbCycleEndKeyboard(2_147_483_647, data, labels).inline_keyboard
      expect(confirm!.callback_data).toBe(data)
      expect(bytes(confirm!.callback_data)).toBeLessThanOrEqual(40)
      expect(cancel!.callback_data).toBe('ib:x:2147483647')
    }
  })
})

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
