import { describe, expect, test } from 'bun:test'
import { ratioLabel, renderSplitRecorded, type SplitRecordedView } from '../src/splits'

const view = (o: Partial<SplitRecordedView> = {}): SplitRecordedView => ({
  ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], answerDiffers: [], nearOwnerSplit: null, ...o,
})
const HEAD_EN = 'TQQQ: the provider reports a 2-for-1 split on 2026-12-08. The stored prices were refreshed.'
const NONE_EN = 'No active or paused run trades it.'
const CAL_EN = 'This split is not on the split calendar.'

describe('the line of a split the calendar did not list', () => {
  test('is the last line, after the runs and the near owner split, in both languages', () => {
    const v = view({ ib: [{ id: 200001, name: 'Tq' }], nearOwnerSplit: '2026-12-07', notOnCalendar: true })
    const lines = renderSplitRecorded(v, 'en').split('\n')
    expect(lines.at(-1)).toBe(CAL_EN)
    expect(lines).toHaveLength(4)
    expect(renderSplitRecorded(view({ notOnCalendar: true }), 'en')).toBe([HEAD_EN, NONE_EN, CAL_EN].join('\n'))
    expect(renderSplitRecorded(view({ notOnCalendar: true }), 'ko').split('\n').at(-1)).toBe('이 분할은 분할 일정에 없습니다.')
  })

  test('is left out when the view does not say so', () => {
    expect(renderSplitRecorded(view(), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view({ notOnCalendar: false }), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
  })
})

describe('ratioLabel', () => {
  test('a ratio in words, or the text as given when it could not be read', () => {
    expect(ratioLabel(2, 1, 'x', 'en')).toBe('2-for-1')
    expect(ratioLabel(1, 8, 'x', 'ko')).toBe('1대 8')
    expect(ratioLabel(null, null, '5 : x', 'en')).toBe('a split ("5 : x")')
    expect(ratioLabel(2, null, '5 : x', 'en')).toBe('a split ("5 : x")')
  })
})
