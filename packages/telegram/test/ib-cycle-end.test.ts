import { describe, expect, test } from 'bun:test'
import { buildIbCycleEndKeyboard } from '../src/bot'
import { renderIbCycleEndBlocked, renderIbCycleEnds } from '../src/ib'

const head = { name: 'Tq', ticker: 'TQQQ', seq: 1, endsOn: '2026-12-08' }

describe('renderIbCycleEnds', () => {
  const book = [
    { date: '2026-12-04', fills: [] },
    { date: '2026-12-07', fills: [{ side: 'sell' as const, kind: 'take-profit', shares: 7, price: 340_000n }, { side: 'sell' as const, kind: 'quarter', shares: 3, price: 345_000n }] },
  ]

  test('head, the books line and one line per day (a day with nothing filled says so), then the ask; en and ko', () => {
    expect(renderIbCycleEnds({ ...head, book }, 'en')).toBe([
      'Tq (TQQQ): this ends cycle 1 and starts the next one on 2026-12-08. It cannot be undone, and nothing of cycle 1 can be changed afterwards.',
      'These days still run on assumed fills. Their assumed fills will be booked as filled:',
      '2026-12-04: nothing filled',
      '2026-12-07: Sell 7 sh @ $34.00 (take-profit), Sell 3 sh @ $34.50 (quarter sell)',
      'Book every other fill of 2026-12-07 before you confirm: once cycle 1 has ended, no fill of 2026-12-07 or earlier can be added.',
      'Confirm to book this and end the cycle.',
    ].join('\n'))
    expect(renderIbCycleEnds({ ...head, book }, 'ko')).toBe([
      'Tq (TQQQ): 이 기록으로 1번째 사이클이 끝나고 2026-12-08에 다음 사이클이 시작됩니다. 되돌릴 수 없으며, 이후에는 1번째 사이클의 어떤 것도 바꿀 수 없습니다.',
      '다음 날들은 아직 체결을 가정하고 있습니다. 가정한 체결이 체결된 것으로 기록됩니다:',
      '2026-12-04: 체결 없음',
      '2026-12-07: 매도 7주 @ $34.00 (익절), 매도 3주 @ $34.50 (쿼터 매도)',
      '확인하기 전에 2026-12-07의 다른 체결을 모두 먼저 기록하세요. 1번째 사이클이 끝나면 2026-12-07 또는 그 이전 날짜의 체결은 추가할 수 없습니다.',
      '기록하고 사이클을 끝내려면 확인을 누르세요.',
    ].join('\n'))
  })

  test('renderIbCycleEnds with an empty book has no books line', () => {
    expect(renderIbCycleEnds({ ...head, book: [] }, 'en').split('\n')).toEqual([
      'Tq (TQQQ): this ends cycle 1 and starts the next one on 2026-12-08. It cannot be undone, and nothing of cycle 1 can be changed afterwards.',
      'Book every other fill of 2026-12-07 before you confirm: once cycle 1 has ended, no fill of 2026-12-07 or earlier can be added.',
      'Confirm to book this and end the cycle.',
    ])
  })
})

describe('renderIbCycleEndBlocked', () => {
  test('one reason line per day, sale-before-close included', () => {
    const days = [
      { date: '2026-12-04', why: 'flagged' as const },
      { date: '2026-12-07', why: 'wait-close' as const },
      { date: '2026-12-08', why: 'sale-before-close' as const },
    ]
    expect(renderIbCycleEndBlocked({ ...head, days }, 'en').split('\n')).toEqual([
      'Tq (TQQQ): this would end cycle 1, but some of its days cannot be booked as assumed yet. Settle them on the run page first:',
      '2026-12-04: could not be assumed; book it with "Edit and book"',
      '2026-12-07: its close is not counted yet',
      "2026-12-08: this take-profit sale would sell the last shares and end the cycle. It can be booked once 2026-12-08's close is stored (after about 17:00 New York). Until then the take-profit already counts as assumed filled, when the price candles show its price reached.",
    ])
    expect(renderIbCycleEndBlocked({ ...head, days: days.slice(1, 2) }, 'ko').split('\n')).toEqual([
      'Tq (TQQQ): 이 기록으로 1번째 사이클이 끝나지만, 아직 가정대로 기록할 수 없는 날이 있습니다. 먼저 런 페이지에서 이 날들을 확정하세요:',
      '2026-12-07: 종가가 아직 반영되지 않았습니다',
    ])
  })
})

describe('renderIbCycleEndBlocked, rows-waiting', () => {
  const days = [{ date: '2026-12-04', why: 'rows-waiting' as const }]
  test('names the day whose screenshot rows still wait, en and ko', () => {
    expect(renderIbCycleEndBlocked({ ...head, days }, 'en').split('\n').slice(1)).toEqual([
      '2026-12-04: screenshot rows of that day are still waiting; confirm or reject them on the run page first',
    ])
    expect(renderIbCycleEndBlocked({ ...head, days }, 'ko').split('\n').slice(1)).toEqual([
      '2026-12-04: 그날의 스크린샷 체결이 아직 확인을 기다리고 있습니다. 먼저 런 페이지에서 확인하거나 반려하세요',
    ])
  })
})

describe('buildIbCycleEndKeyboard', () => {
  test('one row, Confirm with its data and Cancel ib:x:<runId>', () => {
    expect(buildIbCycleEndKeyboard(7, 'ib:fc:7:2026-12-07', { confirm: 'Confirm', cancel: 'Cancel' })).toEqual({
      inline_keyboard: [[{ text: 'Confirm', callback_data: 'ib:fc:7:2026-12-07' }, { text: 'Cancel', callback_data: 'ib:x:7' }]],
    })
  })

  test('the callback data stays within Telegram\'s 64 bytes for the largest run id', () => {
    const [[confirm]] = buildIbCycleEndKeyboard(2_147_483_647, 'ib:sc:2147483647:2026-12-07', { confirm: 'c', cancel: 'x' }).inline_keyboard
    expect(new TextEncoder().encode(confirm!.callback_data).length).toBeLessThanOrEqual(64)
  })
})
