import { describe, expect, test } from 'bun:test'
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
type Lang = 'en' | 'ko'

describe('the provisional line', () => {
  test('with provisional it is the last line of the skip, waiting and split-hold messages; with false or absent they are unchanged', () => {
    const premarket = { ...hold, trigger: 'premarket' as const }
    const messages: ((provisional: boolean | undefined, lang: Lang) => string)[] = [
      ...[{ ...v, reason: 'no-data' as const, until: '15:00' }, { ...v, reason: 'no-funds' as const }, { ...v }]
        .map((view) => (provisional: boolean | undefined, lang: Lang) => renderIbSkipped({ ...view, provisional }, lang)),
      // the waiting message: after the assumed days, and not in the head
      (provisional, lang) => renderIbWaiting({ ...waiting, until: '15:00', provisional }, lang).join('\n'),
      ...[hold, { ...hold, prevClose: null, lastClose: null }, premarket, { ...premarket, sentAt: '04:30' }]
        .map((view) => (provisional: boolean | undefined, lang: Lang) => renderIbSplitHold({ ...view, provisional }, lang)),
    ]
    for (const [lang, text] of langs) {
      for (const [i, message] of messages.entries()) {
        const plain = message(undefined, lang)
        expect(plain).not.toContain(text)
        expect([i, message(false, lang)]).toEqual([i, plain])
        expect([i, message(true, lang)]).toEqual([i, `${plain}\n${text}`])
      }
    }
  })
})
