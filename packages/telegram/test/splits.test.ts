import { describe, test, expect } from 'bun:test'
import { renderSplitRecorded, renderSplitRecordedHead, type SplitRecordedView } from '../src/splits'

const IB = [{ id: 200001, name: 'Tq' }, { id: 200003, name: 'Tq two' }]
const OTHER = [{ id: 7, name: 'Mr' }, { id: 100002, name: 'Vr' }]

const view = (o: Partial<SplitRecordedView> = {}): SplitRecordedView => ({
  ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, replacedOwner: false, ib: [], ibAnswered: [], ibMismatch: [], held: [], answerDiffers: [], nearOwnerSplit: null, ...o,
})

const HEAD_EN = 'TQQQ: the provider reports a 2-for-1 split on 2026-12-08. The stored prices were refreshed.'
const HEAD_KO = 'TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.'
const PLAIN_HEAD_EN = 'TQQQ: the provider reports a 2-for-1 split on 2026-12-08. No stored price is dated before it, so none changed.'
const PLAIN_HEAD_KO = 'TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 그 이전 날짜의 저장된 가격이 없어 바뀐 가격은 없습니다.'
const REPLACED_EN = 'TQQQ: the provider now reports a 2-for-1 split on 2026-12-08. It replaces the split entered by hand. The stored prices were refreshed.'
const REPLACED_KO = 'TQQQ: 가격 제공처가 이제 2026-12-08의 2대 1 분할을 보고합니다. 직접 입력한 분할을 대체했고, 저장된 가격을 새로 받았습니다.'
const HINT_EN = ' Answer on the run\'s page, or with "Split as assumed" under its next orders message.'
const HINT_KO = ' 런 페이지에서 답하거나, 다음 주문 메시지 아래의 "가정대로 분할" 버튼으로 답하세요.'
const IB_EN = `IB runs assume it until you answer: #200001 Tq, #200003 Tq two.${HINT_EN}`
const IB_KO = `IB 런은 답하기 전까지 분할을 가정합니다: #200001 Tq, #200003 Tq two.${HINT_KO}`
const HELD_EN = 'MR and VR runs on it are held until you answer: #7 Mr, #100002 Vr. Answer on Telegram or on the run\'s page.'
const HELD_KO = 'MR과 VR 런은 답하기 전까지 보류됩니다: #7 Mr, #100002 Vr. 텔레그램 또는 런 페이지에서 답하세요.'
const NONE_EN = 'No active or paused run trades it.'
const NONE_KO = '이 종목을 거래하는 활성 또는 일시정지 런이 없습니다.'

describe('renderSplitRecorded', () => {
  test('IB runs and held runs: the head, then one line for each group', () => {
    expect(renderSplitRecorded(view({ ib: IB, held: OTHER }), 'en')).toBe([HEAD_EN, IB_EN, HELD_EN].join('\n'))
    expect(renderSplitRecorded(view({ ib: IB, held: OTHER }), 'ko')).toBe([HEAD_KO, IB_KO, HELD_KO].join('\n'))
  })

  test('IB runs only: no line about MR and VR runs', () => {
    expect(renderSplitRecorded(view({ ib: IB }), 'en')).toBe([HEAD_EN, IB_EN].join('\n'))
    expect(renderSplitRecorded(view({ ib: IB }), 'ko')).toBe([HEAD_KO, IB_KO].join('\n'))
  })

  test('held MR and VR runs only: no line about IB runs', () => {
    expect(renderSplitRecorded(view({ held: OTHER }), 'en')).toBe([HEAD_EN, HELD_EN].join('\n'))
    expect(renderSplitRecorded(view({ held: OTHER }), 'ko')).toBe([HEAD_KO, HELD_KO].join('\n'))
  })

  test('no run: the none line', () => {
    expect(renderSplitRecorded(view(), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view(), 'ko')).toBe([HEAD_KO, NONE_KO].join('\n'))
  })

  test('a record that replaced the owner\'s split has its own head, with every combination below it', () => {
    const replaced = (o: Partial<SplitRecordedView> = {}) => view({ replacedOwner: true, ...o })
    expect(renderSplitRecorded(replaced({ ib: IB, held: OTHER }), 'en')).toBe([REPLACED_EN, IB_EN, HELD_EN].join('\n'))
    expect(renderSplitRecorded(replaced({ ib: IB, held: OTHER }), 'ko')).toBe([REPLACED_KO, IB_KO, HELD_KO].join('\n'))
    expect(renderSplitRecorded(replaced({ ib: IB }), 'en')).toBe([REPLACED_EN, IB_EN].join('\n'))
    expect(renderSplitRecorded(replaced({ ib: IB }), 'ko')).toBe([REPLACED_KO, IB_KO].join('\n'))
    expect(renderSplitRecorded(replaced({ held: OTHER }), 'en')).toBe([REPLACED_EN, HELD_EN].join('\n'))
    expect(renderSplitRecorded(replaced({ held: OTHER }), 'ko')).toBe([REPLACED_KO, HELD_KO].join('\n'))
    expect(renderSplitRecorded(replaced(), 'en')).toBe([REPLACED_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(replaced(), 'ko')).toBe([REPLACED_KO, NONE_KO].join('\n'))
  })

  test('IB runs that already answered, and those that answered with another ratio, each have their line after the assuming runs', () => {
    const answered = [{ id: 200004, name: 'Fixed' }, { id: 200005, name: 'Denied' }]
    const mismatch = [{ id: 200006, name: 'Typed', ratioNum: 3, ratioDen: 2 }, { id: 200007, name: 'Reverse', ratioNum: 1, ratioDen: 4 }]
    const all = view({ ib: IB, ibAnswered: answered, ibMismatch: mismatch, held: OTHER })
    expect(renderSplitRecorded(all, 'en')).toBe([
      HEAD_EN, IB_EN,
      'IB runs that already have an answer for that day keep it: #200004 Fixed, #200005 Denied.',
      'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: #200006 Typed (3-for-2), #200007 Reverse (1-for-4).',
      HELD_EN,
    ].join('\n'))
    expect(renderSplitRecorded(all, 'ko')).toBe([
      HEAD_KO, IB_KO,
      '그날에 이미 답이 있는 IB 런은 그 답을 유지합니다: #200004 Fixed, #200005 Denied.',
      '다른 비율로 답한 IB 런이 있습니다. 답을 취소하고 다시 답하거나 수량과 가격을 수정하세요: #200006 Typed (3-for-2), #200007 Reverse (1-for-4).',
      HELD_KO,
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
    const near = view({ ib: IB, held: OTHER, nearOwnerSplit: '2026-12-07' })
    const NEAR_EN = 'A split entered by hand is recorded for 2026-12-07. If it is the same split, take its answers back and remove it, or it counts twice.'
    const NEAR_KO = '직접 입력한 분할이 2026-12-07에 기록되어 있습니다. 같은 분할이라면 그 답을 취소하고 삭제하세요. 그렇지 않으면 두 번 반영됩니다.'
    expect(renderSplitRecorded(near, 'en')).toBe([HEAD_EN, IB_EN, HELD_EN, NEAR_EN].join('\n'))
    expect(renderSplitRecorded(near, 'ko')).toBe([HEAD_KO, IB_KO, HELD_KO, NEAR_KO].join('\n'))
    expect(renderSplitRecorded(view({ nearOwnerSplit: '2026-12-07' }), 'en')).toBe([HEAD_EN, NONE_EN, NEAR_EN].join('\n'))
    expect(renderSplitRecorded(view({ nearOwnerSplit: '2026-12-07' }), 'ko')).toBe([HEAD_KO, NONE_KO, NEAR_KO].join('\n'))
  })

  test('a reverse split keeps the ratio as recorded, and one run has no comma', () => {
    const v = view({ ticker: 'SQQQ', effectiveOn: '2027-01-12', numerator: 1, denominator: 10, ib: [{ id: 200002, name: 'Sq' }] })
    expect(renderSplitRecorded(v, 'en')).toBe([
      'SQQQ: the provider reports a 1-for-10 split on 2027-01-12. The stored prices were refreshed.',
      `IB runs assume it until you answer: #200002 Sq.${HINT_EN}`,
    ].join('\n'))
    expect(renderSplitRecorded(v, 'ko')).toBe([
      'SQQQ: 가격 제공처가 2027-01-12에 1대 10 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.',
      `IB 런은 답하기 전까지 분할을 가정합니다: #200002 Sq.${HINT_KO}`,
    ].join('\n'))
  })

  test('a run name that looks like a placeholder is shown as it is', () => {
    expect(renderSplitRecorded(view({ ib: [{ id: 200001, name: '{ticker}' }] }), 'en')).toBe([HEAD_EN, `IB runs assume it until you answer: #200001 {ticker}.${HINT_EN}`].join('\n'))
  })
})

describe('renderSplitRecorded: refreshed or not, a corrected ratio, older splits, runs left out', () => {
  const PLAIN_EN = 'TQQQ: the provider now reports a 2-for-1 split on 2026-12-08. It replaces the split entered by hand. No stored price is dated before it, so none changed.'
  const PLAIN_KO = 'TQQQ: 가격 제공처가 이제 2026-12-08의 2대 1 분할을 보고합니다. 직접 입력한 분할을 대체했습니다. 그 이전 날짜의 저장된 가격이 없어 바뀐 가격은 없습니다.'
  const AMEND = { numerator: 3, denominator: 2 }
  const AMENDED_EN = 'TQQQ: the provider now reports the split of 2026-12-08 as 2-for-1; it was recorded as 3-for-2. The record and the stored prices were corrected.'
  const AMENDED_KO = 'TQQQ: 가격 제공처가 이제 2026-12-08의 분할을 2대 1(으)로 보고합니다. 기록되어 있던 비율: 3대 2. 기록과 저장된 가격을 바로잡았습니다.'
  const AMENDED_PLAIN_EN = 'TQQQ: the provider now reports the split of 2026-12-08 as 2-for-1; it was recorded as 3-for-2. The record was corrected; no stored price is dated before it.'
  const AMENDED_PLAIN_KO = 'TQQQ: 가격 제공처가 이제 2026-12-08의 분할을 2대 1(으)로 보고합니다. 기록되어 있던 비율: 3대 2. 기록을 바로잡았습니다. 그 이전 날짜의 저장된 가격은 없습니다.'

  test('refreshed absent or true renders as today; false uses the plain head, of a plain record and of a replacing record', () => {
    expect(renderSplitRecorded(view({ refreshed: true }), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view({ replacedOwner: true, refreshed: true }), 'ko')).toBe([REPLACED_KO, NONE_KO].join('\n'))
    expect(renderSplitRecorded(view({ replacedOwner: true, refreshed: false }), 'en')).toBe([PLAIN_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view({ replacedOwner: true, refreshed: false }), 'ko')).toBe([PLAIN_KO, NONE_KO].join('\n'))
    expect(renderSplitRecorded(view({ refreshed: false }), 'en')).toBe([PLAIN_HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view({ refreshed: false }), 'ko')).toBe([PLAIN_HEAD_KO, NONE_KO].join('\n'))
    expect(renderSplitRecordedHead(view({ refreshed: false }), 'en')).toBe(PLAIN_HEAD_EN)
    expect(renderSplitRecordedHead(view({ refreshed: false }), 'ko')).toBe(PLAIN_HEAD_KO)
    expect(renderSplitRecordedHead(view({}), 'en')).toBe(HEAD_EN)
  })

  test('an amendment has its own heads, with and without a refresh', () => {
    const amended = (o: Partial<SplitRecordedView> = {}) => view({ amendedFrom: AMEND, ...o })
    expect(renderSplitRecordedHead(amended(), 'en')).toBe(AMENDED_EN)
    expect(renderSplitRecordedHead(amended(), 'ko')).toBe(AMENDED_KO)
    expect(renderSplitRecordedHead(amended({ refreshed: false }), 'en')).toBe(AMENDED_PLAIN_EN)
    expect(renderSplitRecordedHead(amended({ refreshed: false }), 'ko')).toBe(AMENDED_PLAIN_KO)
    expect(renderSplitRecordedHead(amended({ replacedOwner: true }), 'en')).toBe(AMENDED_EN)
    expect(renderSplitRecordedHead(view({ amendedFrom: null }), 'en')).toBe(HEAD_EN)
  })

  test('on an amendment the assuming runs have split-amended-ib, with the new ratio', () => {
    const v = view({ amendedFrom: AMEND, ib: IB, held: OTHER })
    expect(renderSplitRecorded(v, 'en')).toBe([
      AMENDED_EN,
      'IB runs that assumed the split now assume it as 2-for-1, and their books change. An active run whose orders were sent today gets them again, with the replace line, when they changed: #200001 Tq, #200003 Tq two.',
      HELD_EN,
    ].join('\n'))
    expect(renderSplitRecorded(v, 'ko')).toBe([
      AMENDED_KO,
      '분할을 가정하던 IB 런은 이제 2대 1(으)로 가정하며 장부가 바뀝니다. 오늘 주문을 보낸 활성 런은 주문이 바뀌었으면 대체 안내와 함께 다시 받습니다: #200001 Tq, #200003 Tq two.',
      HELD_KO,
    ].join('\n'))
  })

  test('noneAffected swaps the none line for the none-affected line', () => {
    const NONE_AFFECTED_EN = 'No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split.'
    const NONE_AFFECTED_KO = '영향을 받는 활성 또는 일시정지 런이 없습니다. 이 종목의 런(IB는 현재 사이클)은 분할 이후에 시작했습니다.'
    expect(renderSplitRecorded(view({ noneAffected: true }), 'en')).toBe([HEAD_EN, NONE_AFFECTED_EN].join('\n'))
    expect(renderSplitRecorded(view({ noneAffected: true }), 'ko')).toBe([HEAD_KO, NONE_AFFECTED_KO].join('\n'))
    expect(renderSplitRecorded(view({ noneAffected: false }), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view({ noneAffected: true, held: OTHER }), 'en')).toBe([HEAD_EN, HELD_EN].join('\n'))
  })

  test('the older line comes last, after the calendar line, and an empty list adds nothing', () => {
    const older = [{ effectiveOn: '2026-10-05', numerator: 3, denominator: 2 }, { effectiveOn: '2026-11-02', numerator: 1, denominator: 4 }]
    const v = view({ ib: IB, nearOwnerSplit: '2026-12-07', notOnCalendar: true, older })
    const lines = renderSplitRecorded(v, 'en').split('\n')
    expect(lines.at(-1)).toBe('Also recorded 2 older split(s) without a notice: 2026-10-05 3-for-2, 2026-11-02 1-for-4.')
    expect(lines.at(-2)).toBe('This split is not on the split calendar.')
    expect(renderSplitRecorded(v, 'ko').split('\n').at(-1)).toBe('알림 없이 기록한 이전 분할 2건: 2026-10-05 3대 2, 2026-11-02 1대 4.')
    expect(renderSplitRecorded(view({ older: [] }), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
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

describe('renderSplitRecorded, MR and VR runs of G15', () => {
  const answered = [{ id: 9, name: 'Done' }]
  const differs = [
    { run: { id: 7, name: 'Mr' }, answered: '1-for-10', recorded: '1-for-8' },
    { run: { id: 100002, name: 'Vr' }, answered: '1-for-10 (2026-12-07)', recorded: '1-for-10 (2026-12-08)' },
  ]

  test('runs that answered keep their answer, one line', () => {
    expect(renderSplitRecorded(view({ answered }), 'en')).toBe([HEAD_EN, 'MR and VR runs that already answered it keep their answer: #9 Done.'].join('\n'))
    expect(renderSplitRecorded(view({ answered }), 'ko')).toBe([HEAD_KO, 'MR과 VR 런 중 이미 답한 런은 그 답을 유지합니다: #9 Done.'].join('\n'))
  })

  test('an answer of another ratio or day has one line for each run', () => {
    expect(renderSplitRecorded(view({ answerDiffers: differs }), 'en')).toBe([
      HEAD_EN,
      '#7 Mr answered 1-for-10, the provider recorded 1-for-8: check the answer.',
      '#100002 Vr answered 1-for-10 (2026-12-07), the provider recorded 1-for-10 (2026-12-08): check the answer.',
    ].join('\n'))
    expect(renderSplitRecorded(view({ answerDiffers: differs }), 'ko')).toBe([
      HEAD_KO,
      '#7 Mr: 답변 1-for-10, 가격 제공처 기록 1-for-8. 답을 확인하세요.',
      '#100002 Vr: 답변 1-for-10 (2026-12-07), 가격 제공처 기록 1-for-10 (2026-12-08). 답을 확인하세요.',
    ].join('\n'))
  })

  test('held, answered and differing lines come after the IB lines, and any of them replaces the none line', () => {
    const all = view({ ib: IB, held: OTHER, answered, answerDiffers: differs.slice(0, 1) })
    const lines = renderSplitRecorded(all, 'en').split('\n')
    expect(lines).toHaveLength(5)
    expect(lines[1]).toBe(IB_EN)
    expect(lines[2]).toBe(HELD_EN)
    expect(lines[3]).toStartWith('MR and VR runs that already answered it')
    expect(lines[4]).toBe('#7 Mr answered 1-for-10, the provider recorded 1-for-8: check the answer.')
    expect(renderSplitRecorded(view({ answerDiffers: differs.slice(0, 1) }), 'en')).not.toContain(NONE_EN)
    expect(renderSplitRecorded(view({ answered }), 'en')).not.toContain(NONE_EN)
  })

  test('the old line that said MR and VR are not adjusted is gone', () => {
    expect(renderSplitRecorded(view({ held: OTHER }), 'en')).not.toContain('not adjusted')
    expect(renderSplitRecorded(view({ held: OTHER }), 'ko')).not.toContain('반영하지 않습니다')
  })
})
