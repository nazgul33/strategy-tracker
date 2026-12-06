import { describe, test, expect } from 'bun:test'
import { renderIbSkipped } from '../src/ib'

describe('renderIbSkipped', () => {
  const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08' }
  test('says there are no orders today and why', () => {
    const out = renderIbSkipped(v, 'en')
    expect(out).toContain('Soxl  SOXL')
    expect(out).toContain('No orders')
    expect(out).toContain('2026-12-08')
    expect(out).toContain('last close')
    expect(renderIbSkipped({ ...v, reason: 'no-funds' }, 'en')).toContain('cash')
    expect(renderIbSkipped(v, 'ko')).not.toBe(out)
  })
  test('the no-funds skip says to close the run and start a new one', () => {
    expect(renderIbSkipped({ ...v, reason: 'no-funds' }, 'en')).toContain('Close this run and start a new one.')
    expect(renderIbSkipped({ ...v, reason: 'no-funds' }, 'ko')).toContain('이 런을 종료하고 새 런을 시작하세요.')
  })
  test('an unsettled cycle has its own line in both languages', () => {
    expect(renderIbSkipped({ ...v, reason: 'unsettled' }, 'en')).toBe(
      'Soxl  SOXL — No orders yet today (2026-12-08): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle; its orders then go out.',
    )
    expect(renderIbSkipped({ ...v, reason: 'unsettled' }, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 사이클이 끝난 것으로 보이지만 그 전에 체결 여부를 가정하고 있는 날이나 가정한 분할이 아직 확정되지 않았습니다. 런 페이지에서 확정하면 다음 사이클이 시작되고 그 주문이 나갑니다.',
    )
  })
  test('a pending split has its own line in both languages', () => {
    expect(renderIbSkipped({ ...v, reason: 'split-pending' }, 'en')).toBe(
      'Soxl  SOXL — No orders yet today (2026-12-08): the provider reports a split, but the price history could not be refreshed. The orders go out by themselves once the split is recorded.',
    )
    expect(renderIbSkipped({ ...v, reason: 'split-pending' }, 'ko')).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 아직 나가지 않았습니다: 가격 제공처가 분할을 보고했지만 저장된 가격을 새로 받지 못했습니다. 분할이 기록되면 주문이 자동으로 나갑니다.',
    )
  })
  test('an expected split has its own line in both languages, with the ratio as the calendar lists it', () => {
    const expected = { effectiveOn: '2026-12-07', numerator: 3, denominator: 2, ratioText: '3 : 2' }
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'en')).toBe(
      'Soxl (SOXL): the split calendar lists 3-for-2 for 2026-12-07 and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split or you dismiss the calendar entry on the run\'s page (if it is wrong), and within half an hour after you enter the split or fix shares and price there.',
    )
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'ko')).toBe(
      'Soxl (SOXL): 분할 일정에 2026-12-07에 3대 2 분할이 올라 있지만 가격 제공처가 아직 보고하지 않아 주문을 아직 보내지 않았습니다. 가격 제공처가 분할을 보고하거나 런 페이지에서 (일정이 잘못되었다면) 그 항목을 무시하면 주문이 자동으로 나가고, 그곳에서 분할을 입력하거나 수량과 가격을 수정하면 30분 안에 나갑니다.',
    )
  })
  test('an expected split whose ratio could not be read is worded with the calendar\'s own text', () => {
    const expected = { effectiveOn: '2026-12-07', numerator: null, denominator: null, ratioText: 'two for one' }
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'en')).toContain('lists a split ("two for one") for 2026-12-07 and')
    expect(renderIbSkipped({ ...v, reason: 'split-expected', expected }, 'ko')).toContain('2026-12-07에 "two for one" 분할이 올라 있지만')
  })
  test('an expected split without the entry is a mistake of the caller', () => {
    expect(() => renderIbSkipped({ ...v, reason: 'split-expected' }, 'en')).toThrow()
  })
})
