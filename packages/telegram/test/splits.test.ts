import { describe, test, expect } from 'bun:test'
import { renderSplitRecorded, renderSplitRecordedHead, type SplitRecordedView } from '../src/splits'

const IB = [{ id: 200001, name: 'Tq' }, { id: 200003, name: 'Tq two' }]
const OTHER = [{ id: 7, name: 'Mr' }, { id: 100002, name: 'Vr' }]

const view = (o: Partial<SplitRecordedView> = {}): SplitRecordedView => ({
  ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], other: [], nearOwnerSplit: null, ...o,
})

const HEAD_EN = 'TQQQ: the provider reports a 2-for-1 split on 2026-12-08. The stored prices were refreshed.'
const HEAD_KO = 'TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.'
const REPLACED_EN = 'TQQQ: the provider now reports a 2-for-1 split on 2026-12-08. It replaces the split entered by hand. The stored prices were refreshed.'
const REPLACED_KO = 'TQQQ: 가격 제공처가 이제 2026-12-08의 2대 1 분할을 보고합니다. 직접 입력한 분할을 대체했고, 저장된 가격을 새로 받았습니다.'
const IB_EN = 'IB runs assume it until you answer: #200001 Tq, #200003 Tq two.'
const IB_KO = 'IB 런은 답하기 전까지 분할을 가정합니다: #200001 Tq, #200003 Tq two.'
const OTHER_EN = 'MR and VR runs are not adjusted for splits; check their books: #7 Mr, #100002 Vr.'
const OTHER_KO = 'MR과 VR 런은 분할을 반영하지 않습니다. 장부를 확인하세요: #7 Mr, #100002 Vr.'
const NONE_EN = 'No active or paused run trades it.'
const NONE_KO = '이 종목을 거래하는 활성 또는 일시정지 런이 없습니다.'

describe('renderSplitRecorded', () => {
  test('IB runs and other runs: the head, then one line for each group', () => {
    expect(renderSplitRecorded(view({ ib: IB, other: OTHER }), 'en')).toBe([HEAD_EN, IB_EN, OTHER_EN].join('\n'))
    expect(renderSplitRecorded(view({ ib: IB, other: OTHER }), 'ko')).toBe([HEAD_KO, IB_KO, OTHER_KO].join('\n'))
  })

  test('IB runs only: no line about MR and VR runs', () => {
    expect(renderSplitRecorded(view({ ib: IB }), 'en')).toBe([HEAD_EN, IB_EN].join('\n'))
    expect(renderSplitRecorded(view({ ib: IB }), 'ko')).toBe([HEAD_KO, IB_KO].join('\n'))
  })

  test('MR and VR runs only: no line about IB runs', () => {
    expect(renderSplitRecorded(view({ other: OTHER }), 'en')).toBe([HEAD_EN, OTHER_EN].join('\n'))
    expect(renderSplitRecorded(view({ other: OTHER }), 'ko')).toBe([HEAD_KO, OTHER_KO].join('\n'))
  })

  test('no run: the none line', () => {
    expect(renderSplitRecorded(view(), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view(), 'ko')).toBe([HEAD_KO, NONE_KO].join('\n'))
  })

  test('a record that replaced the owner\'s split has its own head, with every combination below it', () => {
    const replaced = (o: Partial<SplitRecordedView> = {}) => view({ replacedOwner: true, ...o })
    expect(renderSplitRecorded(replaced({ ib: IB, other: OTHER }), 'en')).toBe([REPLACED_EN, IB_EN, OTHER_EN].join('\n'))
    expect(renderSplitRecorded(replaced({ ib: IB, other: OTHER }), 'ko')).toBe([REPLACED_KO, IB_KO, OTHER_KO].join('\n'))
    expect(renderSplitRecorded(replaced({ ib: IB }), 'en')).toBe([REPLACED_EN, IB_EN].join('\n'))
    expect(renderSplitRecorded(replaced({ ib: IB }), 'ko')).toBe([REPLACED_KO, IB_KO].join('\n'))
    expect(renderSplitRecorded(replaced({ other: OTHER }), 'en')).toBe([REPLACED_EN, OTHER_EN].join('\n'))
    expect(renderSplitRecorded(replaced({ other: OTHER }), 'ko')).toBe([REPLACED_KO, OTHER_KO].join('\n'))
    expect(renderSplitRecorded(replaced(), 'en')).toBe([REPLACED_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(replaced(), 'ko')).toBe([REPLACED_KO, NONE_KO].join('\n'))
  })

  test('IB runs that already answered, and those that answered with another ratio, each have their line after the assuming runs', () => {
    const answered = [{ id: 200004, name: 'Fixed' }, { id: 200005, name: 'Denied' }]
    const mismatch = [{ id: 200006, name: 'Typed', ratioNum: 3, ratioDen: 2 }, { id: 200007, name: 'Reverse', ratioNum: 1, ratioDen: 4 }]
    const all = view({ ib: IB, ibAnswered: answered, ibMismatch: mismatch, other: OTHER })
    expect(renderSplitRecorded(all, 'en')).toBe([
      HEAD_EN, IB_EN,
      'IB runs that already have an answer for that day keep it: #200004 Fixed, #200005 Denied.',
      'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: #200006 Typed (3-for-2), #200007 Reverse (1-for-4).',
      OTHER_EN,
    ].join('\n'))
    expect(renderSplitRecorded(all, 'ko')).toBe([
      HEAD_KO, IB_KO,
      '그날에 이미 답이 있는 IB 런은 그 답을 유지합니다: #200004 Fixed, #200005 Denied.',
      '다른 비율로 답한 IB 런이 있습니다. 답을 취소하고 다시 답하거나 수량과 가격을 수정하세요: #200006 Typed (3-for-2), #200007 Reverse (1-for-4).',
      OTHER_KO,
    ].join('\n'))
  })

  test('either of the two lines alone: no line for an empty group, and no none line', () => {
    const answered = view({ ibAnswered: [{ id: 200004, name: 'Fixed' }] })
    expect(renderSplitRecorded(answered, 'en')).toBe([HEAD_EN, 'IB runs that already have an answer for that day keep it: #200004 Fixed.'].join('\n'))
    expect(renderSplitRecorded(answered, 'ko')).toBe([HEAD_KO, '그날에 이미 답이 있는 IB 런은 그 답을 유지합니다: #200004 Fixed.'].join('\n'))
    const mismatch = view({ replacedOwner: true, ibMismatch: [{ id: 200006, name: 'Typed', ratioNum: 3, ratioDen: 2 }] })
    expect(renderSplitRecorded(mismatch, 'en')).toBe([
      REPLACED_EN, 'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: #200006 Typed (3-for-2).',
    ].join('\n'))
    expect(renderSplitRecorded(mismatch, 'ko')).toBe([
      REPLACED_KO, '다른 비율로 답한 IB 런이 있습니다. 답을 취소하고 다시 답하거나 수량과 가격을 수정하세요: #200006 Typed (3-for-2).',
    ].join('\n'))
  })

  test('an owner\'s split recorded nearby is pointed out in the last line', () => {
    const near = view({ ib: IB, other: OTHER, nearOwnerSplit: '2026-12-07' })
    const NEAR_EN = 'A split entered by hand is recorded for 2026-12-07. If it is the same split, take its answers back and remove it, or it counts twice.'
    const NEAR_KO = '직접 입력한 분할이 2026-12-07에 기록되어 있습니다. 같은 분할이라면 그 답을 취소하고 삭제하세요. 그렇지 않으면 두 번 반영됩니다.'
    expect(renderSplitRecorded(near, 'en')).toBe([HEAD_EN, IB_EN, OTHER_EN, NEAR_EN].join('\n'))
    expect(renderSplitRecorded(near, 'ko')).toBe([HEAD_KO, IB_KO, OTHER_KO, NEAR_KO].join('\n'))
    expect(renderSplitRecorded(view({ nearOwnerSplit: '2026-12-07' }), 'en')).toBe([HEAD_EN, NONE_EN, NEAR_EN].join('\n'))
    expect(renderSplitRecorded(view({ nearOwnerSplit: '2026-12-07' }), 'ko')).toBe([HEAD_KO, NONE_KO, NEAR_KO].join('\n'))
  })

  test('a reverse split keeps the ratio as recorded, and one run has no comma', () => {
    const v = view({ ticker: 'SQQQ', effectiveOn: '2027-01-12', numerator: 1, denominator: 10, ib: [{ id: 200002, name: 'Sq' }] })
    expect(renderSplitRecorded(v, 'en')).toBe([
      'SQQQ: the provider reports a 1-for-10 split on 2027-01-12. The stored prices were refreshed.',
      'IB runs assume it until you answer: #200002 Sq.',
    ].join('\n'))
    expect(renderSplitRecorded(v, 'ko')).toBe([
      'SQQQ: 가격 제공처가 2027-01-12에 1대 10 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.',
      'IB 런은 답하기 전까지 분할을 가정합니다: #200002 Sq.',
    ].join('\n'))
  })

  test('a run name that looks like a placeholder is shown as it is', () => {
    expect(renderSplitRecorded(view({ ib: [{ id: 200001, name: '{ticker}' }] }), 'en')).toBe([HEAD_EN, 'IB runs assume it until you answer: #200001 {ticker}.'].join('\n'))
  })
})

describe('renderSplitRecordedHead', () => {
  test('the head line alone, for a notice that cannot name the runs', () => {
    expect(renderSplitRecordedHead(view(), 'en')).toBe(HEAD_EN)
    expect(renderSplitRecordedHead(view(), 'ko')).toBe(HEAD_KO)
    expect(renderSplitRecordedHead(view({ replacedOwner: true }), 'en')).toBe(REPLACED_EN)
    expect(renderSplitRecordedHead(view({ replacedOwner: true }), 'ko')).toBe(REPLACED_KO)
  })
})
