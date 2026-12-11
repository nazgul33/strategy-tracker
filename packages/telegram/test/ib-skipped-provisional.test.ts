import { describe, expect, test } from 'bun:test'
import { t } from '../src/i18n'
import { renderIbSkipped, renderIbSplitHold, renderIbWaiting } from '../src/ib'

const PROV_EN = 'Provisional orders were sent earlier for this day; they are not confirmed and not assumed filled. Cancel them at your broker.'
const PROV_KO = '이 날의 임시 주문을 앞서 보냈습니다. 그 주문 내용은 최종 확정되지 않았고 체결된 것으로 가정하지도 않습니다. 증권사에서 취소하세요.'

const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }
const hold = { runId: 200001, name: 'Soxl', ticker: 'SOXL', prevDate: '2026-12-04', prevClose: 100_000n, lastDate: '2026-12-07', lastClose: 50_000n }
const day = {
  date: '2026-12-08', close: 310_200n, high: 318_000n, flag: null,
  rows: [{ side: 'sell' as const, type: 'limit' as const, kind: 'take-profit' as const, price: 362_000n, shares: 100, outcome: 'filled' as const, fillPrice: 362_000n, place: 'after-close' as const, seen: null }],
}
const waiting = { ...v, assumedSplits: [], assumedDays: [day] }

const langs = [['en', PROV_EN], ['ko', PROV_KO]] as const
const lastLine = (text: string) => text.split('\n').at(-1)

describe('the provisional line', () => {
  test('the text is the same in the catalog, in both languages', () => {
    expect(t('ib-skipped-provisional', 'en')).toBe(PROV_EN)
    expect(t('ib-skipped-provisional', 'ko')).toBe(PROV_KO)
  })

  test('renderIbSkipped: with provisional it is the last line, with false or absent the message is unchanged', () => {
    for (const [lang, text] of langs) {
      for (const view of [{ ...v, reason: 'no-data' as const, until: '15:00' }, { ...v, reason: 'no-funds' as const }, { ...v }]) {
        const plain = renderIbSkipped(view, lang)
        expect(renderIbSkipped({ ...view, provisional: false }, lang)).toBe(plain)
        expect(renderIbSkipped({ ...view, provisional: undefined }, lang)).toBe(plain)
        expect(renderIbSkipped({ ...view, provisional: true }, lang)).toBe(`${plain}\n${text}`)
        expect(plain).not.toContain(text)
      }
    }
  })

  test('renderIbWaiting: the line closes the message, after the assumed days, and not in the head', () => {
    for (const [lang, text] of langs) {
      const plain = renderIbWaiting({ ...waiting, until: '15:00' }, lang)
      expect(renderIbWaiting({ ...waiting, until: '15:00', provisional: false }, lang)).toEqual(plain)
      expect(renderIbWaiting({ ...waiting, until: '15:00', provisional: undefined }, lang)).toEqual(plain)
      const lines = renderIbWaiting({ ...waiting, until: '15:00', provisional: true }, lang).join('\n').split('\n')
      expect(lines.at(-1)).toBe(text)
      expect(lines.slice(0, -1)).toEqual(plain.join('\n').split('\n'))
      expect(lines.filter((l) => l === text)).toHaveLength(1)
    }
  })

  test('renderIbSplitHold: the line is last in the closes and the pre-market hold, with and without the cancel line', () => {
    const premarket = { ...hold, trigger: 'premarket' as const }
    for (const [lang, text] of langs) {
      for (const view of [hold, { ...hold, prevClose: null, lastClose: null }, premarket, { ...premarket, sentAt: '04:30' }]) {
        const plain = renderIbSplitHold(view, lang)
        expect(renderIbSplitHold({ ...view, provisional: false }, lang)).toBe(plain)
        expect(renderIbSplitHold({ ...view, provisional: undefined }, lang)).toBe(plain)
        expect(renderIbSplitHold({ ...view, provisional: true }, lang)).toBe(`${plain}\n${text}`)
        expect(lastLine(renderIbSplitHold({ ...view, provisional: true }, lang))).toBe(text)
      }
    }
  })
})
