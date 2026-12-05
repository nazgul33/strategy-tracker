import { describe, test, expect } from 'bun:test'
import { assumedSplitLines, type IbAssumedSplitLine } from '../src/ib-assumed'

const EMPTIED: IbAssumedSplitLine = {
  effectiveOn: '2026-12-08', ratioNum: 1, ratioDen: 10, source: 'provider', sharesBefore: 9, avgBefore: 100_000n, shares: 0, avg: null,
}
const HOW = 'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.'

describe('an assumed split that takes the last share', () => {
  test('the provider\'s split says the shares round down to none and how to answer with the cash', () => {
    expect(assumedSplitLines([EMPTIED], 'en')).toEqual([
      'The provider reports a 1-for-10 split on 2026-12-08. Assumed until you answer: it rounds the run\'s 9 shares down to none. If your broker paid cash for them, answer with "fix shares and price" and the cash received.',
      HOW,
    ])
  })

  test('an owner\'s split says so', () => {
    expect(assumedSplitLines([{ ...EMPTIED, source: 'owner' }], 'en')[0]).toBe(
      'A 1-for-10 split on 2026-12-08 was entered by hand. Assumed until you answer: it rounds the run\'s 9 shares down to none. If your broker paid cash for them, answer with "fix shares and price" and the cash received.',
    )
  })

  test('Korean', () => {
    expect(assumedSplitLines([EMPTIED], 'ko')[0]).toBe(
      '가격 제공처가 2026-12-08에 1대 10 분할을 보고했습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 9주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 "수량과 가격 수정"으로 받은 현금과 함께 답하세요.',
    )
    expect(assumedSplitLines([{ ...EMPTIED, source: 'owner' }], 'ko')[0]).toBe(
      '2026-12-08의 1대 10 분할이 직접 입력되었습니다. 답하기 전까지 분할이 있었다고 가정합니다: 보유 9주가 내림되어 0주가 됩니다. 증권사가 현금으로 지급했다면 "수량과 가격 수정"으로 받은 현금과 함께 답하세요.',
    )
  })

  test('a run that held no shares before keeps the flat line', () => {
    const flat = { ...EMPTIED, sharesBefore: 0, avgBefore: null }
    expect(assumedSplitLines([flat], 'en')[0]).toBe('The provider reports a 1-for-10 split on 2026-12-08. Assumed until you answer; the run holds no shares.')
    expect(assumedSplitLines([{ ...flat, source: 'owner' }], 'en')[0]).toBe('A 1-for-10 split on 2026-12-08 was entered by hand. Assumed until you answer; the run holds no shares.')
  })
})
