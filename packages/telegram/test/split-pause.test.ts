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

  test('the words for "No split, I am sure" pressed on a run that counts the split', () => {
    expect(t('split-pause-already-counted', 'en', { shares: 60 })).toBe('The run already counts this split: 60 shares. Check the count and resume.')
    expect(t('split-pause-already-counted', 'ko', { shares: 60 })).toBe('이 런은 이미 이 분할을 반영합니다: 60주. 수량을 확인하고 재개하세요.')
  })

  test('the words for a second split that waits after "No split, I am sure"', () => {
    const p = { ticker: 'TQQQ', num: 2, den: 1, day: '2027-02-10' }
    expect(t('split-pause-one-more', 'en', p)).toBe('Your "no split" stands. One more split waits for your answer: TQQQ 2 for 1 on 2027-02-10. The run stays paused.')
    expect(t('split-pause-one-more', 'ko', p)).toBe('"분할 없음"은 그대로입니다. 답할 분할이 하나 더 있습니다: TQQQ 2대 1, 2027-02-10. 런은 일시정지 상태입니다.')
  })

  test('the words for the same orders sent again', () => {
    expect(t('today-same', 'en')).toBe('Nothing changed. Place again only what you cancelled.')
    expect(t('today-same', 'ko')).toBe('바뀐 것이 없습니다. 취소한 주문만 다시 넣으세요.')
  })
})
