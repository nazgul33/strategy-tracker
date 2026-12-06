import { describe, expect, test } from 'bun:test'
import { renderIbWaiting, renderIbWaitingAfterCandles, type IbAssumedDayLine } from '../src/ib'

const DAY: IbAssumedDayLine = {
  date: '2026-12-08', close: 310_200n, high: 318_000n, flag: null,
  rows: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 362_000n, shares: 100, outcome: 'filled', fillPrice: 362_000n, place: 'after-close', seen: null }],
}
const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-09', assumedSplits: [], assumedDays: [DAY] }

const HEAD_EN = 'Soxl  SOXL — New price data for an earlier day shows the cycle may be finished: an assumed take-profit sold the last shares. The orders sent for 2026-12-09 were made before that and belong to the cycle that looks finished: if the take-profit did fill, cancel them at your broker. Settle the assumed days on the run page to start the next cycle; if the take-profit did not fill, use "Edit and book" there.'
const HEAD_KO = 'Soxl  SOXL — 이전 날짜의 새 가격 데이터로 보면 사이클이 끝났을 수 있습니다: 가정한 익절이 마지막 주식을 매도했습니다. 2026-12-09에 보낸 주문은 그 이전에 만들어졌고 끝난 것으로 보이는 사이클에 속합니다. 익절이 체결되었다면 증권사에서 그 주문을 취소하세요. 런 페이지에서 체결 여부를 가정하고 있는 날을 확정하면 다음 사이클이 시작됩니다. 익절이 체결되지 않았다면 그곳의 "수정 후 기록"을 사용하세요.'

describe('renderIbWaitingAfterCandles', () => {
  test('its own head in both languages, then exactly what the waiting message has after its head', () => {
    for (const [lang, head] of [['en', HEAD_EN], ['ko', HEAD_KO]] as const) {
      const lines = renderIbWaitingAfterCandles(v, lang).join('\n').split('\n')
      expect(lines[0]).toBe(head)
      expect(lines.slice(1)).toEqual(renderIbWaiting(v, lang).join('\n').split('\n').slice(1))
      expect(lines.length).toBeGreaterThan(1)
    }
  })

  test('it does not say that no orders were sent, and the 07:00 message keeps its head', () => {
    expect(renderIbWaitingAfterCandles(v, 'en').join('\n')).not.toContain('No orders today')
    expect(renderIbWaitingAfterCandles(v, 'en').join('\n')).not.toContain('No orders yet today')
    expect(renderIbWaitingAfterCandles(v, 'ko').join('\n')).not.toContain('주문이 없습니다')
    expect(renderIbWaitingAfterCandles(v, 'ko').join('\n')).not.toContain('주문이 아직 나가지 않았습니다')
    expect(renderIbWaiting(v, 'en')[0]!.split('\n')[0]).toBe(
      'Soxl  SOXL — No orders yet today (2026-12-09): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle; its orders then go out.',
    )
  })

  test('with nothing assumed it is the head alone', () => {
    expect(renderIbWaitingAfterCandles({ ...v, assumedDays: [] }, 'en')).toEqual([HEAD_EN])
  })
})
