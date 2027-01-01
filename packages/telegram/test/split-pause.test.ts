import { describe, expect, test } from 'bun:test'
import { t } from '../src/i18n'
import { splitPauseLine } from '../src/split-pause'

const split = (numerator: number | null, question: boolean) => ({ found: 'recorded', numerator, denominator: numerator === null ? null : 1, question })

describe('splitPauseLine', () => {
  test.each([
    [2, true, 'Paused: split 2 for 1, not answered', '일시정지: 2대 1 분할, 답하지 않음'],
    [null, true, 'Paused: a split, not answered', '일시정지: 주식 분할, 답하지 않음'],
    [2, false, 'Paused: split 2 for 1, check the count and resume', '일시정지: 2대 1 분할, 수량을 확인하고 재개하세요'],
    [null, false, 'Paused: a split, check the count and resume', '일시정지: 주식 분할, 수량을 확인하고 재개하세요'],
  ] as const)('ratio %s, question %s', (numerator, question, en, ko) => {
    expect(splitPauseLine(split(numerator, question), 'en')).toBe(en)
    expect(splitPauseLine(split(numerator, question), 'ko')).toBe(ko)
  })

  test('the words for the same orders sent again', () => {
    expect(t('today-same', 'en')).toBe('Nothing changed. Place again only what you cancelled.')
    expect(t('today-same', 'ko')).toBe('바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.')
  })
})
