import { describe, test, expect } from 'bun:test'
import { ratioLabel, renderIbSplitMergeAsk, renderIbSplitMerged, renderSplitRecorded, renderSplitRecordedHead, type SplitRecordedView } from '../src/splits'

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
const HELD_EN = 'Paused until you answer: #7 Mr, #100002 Vr. Answer in the split message or on the run\'s page.'
const HELD_KO = '답하기 전까지 일시정지됩니다: #7 Mr, #100002 Vr. 분할 메시지 또는 런 페이지에서 답하세요.'
const NONE_EN = 'No active or paused run trades it.'
const NONE_KO = '이 종목을 거래하는 활성 또는 일시정지 런이 없습니다.'

describe('renderSplitRecorded', () => {
  test('the runs that wait for Resume have a line after those that wait for an answer', () => {
    const v = view({ held: OTHER, paused: IB })
    expect(renderSplitRecorded(v, 'en')).toBe([HEAD_EN, HELD_EN, 'Paused until you press Resume: #200001 Tq, #200003 Tq two. Check your orders at the broker, then press Resume in the split message or on the run\'s page.'].join('\n'))
    expect(renderSplitRecorded(v, 'ko')).toBe([HEAD_KO, HELD_KO, '재개를 누를 때까지 일시정지됩니다: #200001 Tq, #200003 Tq two. 증권사의 주문을 확인한 뒤 분할 메시지 또는 런 페이지에서 재개를 누르세요.'].join('\n'))
    expect(renderSplitRecorded(view({ paused: IB, noneAffected: true }), 'en')).not.toContain(NONE_EN)
  })

  test('the head, then one line for each group of runs, or the none line', () => {
    expect(renderSplitRecorded(view({ ib: IB, held: OTHER }), 'en')).toBe([HEAD_EN, IB_EN, HELD_EN].join('\n'))
    expect(renderSplitRecorded(view({ ib: IB, held: OTHER }), 'ko')).toBe([HEAD_KO, IB_KO, HELD_KO].join('\n'))
    expect(renderSplitRecorded(view({ ib: IB }), 'en')).toBe([HEAD_EN, IB_EN].join('\n'))
    expect(renderSplitRecorded(view({ held: OTHER }), 'en')).toBe([HEAD_EN, HELD_EN].join('\n'))
    expect(renderSplitRecorded(view(), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view(), 'ko')).toBe([HEAD_KO, NONE_KO].join('\n'))
    // a record that replaced the owner's split has its own head
    expect(renderSplitRecorded(view({ replacedOwner: true, ib: IB, held: OTHER }), 'en')).toBe([REPLACED_EN, IB_EN, HELD_EN].join('\n'))
    expect(renderSplitRecorded(view({ replacedOwner: true, ib: IB, held: OTHER }), 'ko')).toBe([REPLACED_KO, IB_KO, HELD_KO].join('\n'))
    // a run name that looks like a placeholder is shown as it is
    expect(renderSplitRecorded(view({ ib: [{ id: 200001, name: '{ticker}' }] }), 'en')).toBe([HEAD_EN, `IB runs assume it until you answer: #200001 {ticker}.${HINT_EN}`].join('\n'))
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

    // either line alone: no line for an empty group, and no none line
    const onlyAnswered = view({ ibAnswered: [{ id: 200004, name: 'Fixed' }] })
    expect(renderSplitRecorded(onlyAnswered, 'en')).toBe([HEAD_EN, 'IB runs that already have an answer for that day keep it: #200004 Fixed.'].join('\n'))
    expect(renderSplitRecorded(onlyAnswered, 'ko')).toBe([HEAD_KO, '그날에 이미 답이 있는 IB 런은 그 답을 유지합니다: #200004 Fixed.'].join('\n'))
    const onlyMismatch = view({ replacedOwner: true, ibMismatch: [{ id: 200006, name: 'Typed', ratioNum: 3, ratioDen: 2 }] })
    expect(renderSplitRecorded(onlyMismatch, 'en')).toBe([
      REPLACED_EN, 'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: #200006 Typed (3-for-2).',
    ].join('\n'))
    expect(renderSplitRecorded(onlyMismatch, 'ko')).toBe([
      REPLACED_KO, '다른 비율로 답한 IB 런이 있습니다. 답을 취소하고 다시 답하거나 수량과 가격을 수정하세요: #200006 Typed (3-for-2).',
    ].join('\n'))
  })

  test('the last lines: an owner\'s split recorded nearby, then not on the calendar, then the older splits', () => {
    const near = view({ ib: IB, held: OTHER, nearOwnerSplit: '2026-12-07' })
    const NEAR_EN = 'A split entered by hand is recorded for 2026-12-07. If it is the same split, take its answers back and remove it, or it counts twice.'
    const NEAR_KO = '직접 입력한 분할이 2026-12-07에 기록되어 있습니다. 같은 분할이라면 그 답을 취소하고 삭제하세요. 그렇지 않으면 두 번 반영됩니다.'
    expect(renderSplitRecorded(near, 'en')).toBe([HEAD_EN, IB_EN, HELD_EN, NEAR_EN].join('\n'))
    expect(renderSplitRecorded(near, 'ko')).toBe([HEAD_KO, IB_KO, HELD_KO, NEAR_KO].join('\n'))
    expect(renderSplitRecorded(view({ nearOwnerSplit: '2026-12-07' }), 'en')).toBe([HEAD_EN, NONE_EN, NEAR_EN].join('\n'))
    expect(renderSplitRecorded(view({ nearOwnerSplit: '2026-12-07' }), 'ko')).toBe([HEAD_KO, NONE_KO, NEAR_KO].join('\n'))

    const older = [{ effectiveOn: '2026-10-05', numerator: 3, denominator: 2 }, { effectiveOn: '2026-11-02', numerator: 1, denominator: 4 }]
    const v = view({ ib: IB, nearOwnerSplit: '2026-12-07', notOnCalendar: true, older })
    const lines = renderSplitRecorded(v, 'en').split('\n')
    expect(lines).toHaveLength(5)
    expect(lines.slice(2)).toEqual([
      NEAR_EN,
      'This split is not on the split calendar.',
      'Also recorded 2 older split(s) without a notice: 2026-10-05 3-for-2, 2026-11-02 1-for-4.',
    ])
    expect(renderSplitRecorded(v, 'ko').split('\n').at(-1)).toBe('알림 없이 기록한 이전 분할 2건: 2026-10-05 3대 2, 2026-11-02 1대 4.')
    expect(renderSplitRecorded(view({ notOnCalendar: true }), 'en')).toBe([HEAD_EN, NONE_EN, 'This split is not on the split calendar.'].join('\n'))
    expect(renderSplitRecorded(view({ notOnCalendar: true }), 'ko').split('\n').at(-1)).toBe('이 분할은 분할 일정에 없습니다.')
    expect(renderSplitRecorded(view({ older: [] }), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
  })

  test('noneAffected swaps the none line for the none-affected line', () => {
    const NONE_AFFECTED_EN = 'No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split.'
    const NONE_AFFECTED_KO = '영향을 받는 활성 또는 일시정지 런이 없습니다. 이 종목의 런(IB는 현재 사이클)은 분할 이후에 시작했습니다.'
    expect(renderSplitRecorded(view({ noneAffected: true }), 'en')).toBe([HEAD_EN, NONE_AFFECTED_EN].join('\n'))
    expect(renderSplitRecorded(view({ noneAffected: true }), 'ko')).toBe([HEAD_KO, NONE_AFFECTED_KO].join('\n'))
    expect(renderSplitRecorded(view({ noneAffected: false }), 'en')).toBe([HEAD_EN, NONE_EN].join('\n'))
    expect(renderSplitRecorded(view({ noneAffected: true, held: OTHER }), 'en')).toBe([HEAD_EN, HELD_EN].join('\n'))
  })
})

describe('renderSplitRecorded: refreshed or not, a corrected ratio', () => {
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

  test('an amendment has its own heads, with and without a refresh, and tells the assuming runs the new ratio', () => {
    const amended = (o: Partial<SplitRecordedView> = {}) => view({ amendedFrom: AMEND, ...o })
    expect(renderSplitRecordedHead(amended(), 'en')).toBe(AMENDED_EN)
    expect(renderSplitRecordedHead(amended(), 'ko')).toBe(AMENDED_KO)
    expect(renderSplitRecordedHead(amended({ refreshed: false }), 'en')).toBe(AMENDED_PLAIN_EN)
    expect(renderSplitRecordedHead(amended({ refreshed: false }), 'ko')).toBe(AMENDED_PLAIN_KO)
    expect(renderSplitRecordedHead(amended({ replacedOwner: true }), 'en')).toBe(AMENDED_EN)
    expect(renderSplitRecordedHead(view({ amendedFrom: null }), 'en')).toBe(HEAD_EN)

    const v = view({ amendedFrom: AMEND, ib: IB, held: OTHER })
    expect(renderSplitRecorded(v, 'en')).toBe([
      AMENDED_EN,
      'IB runs that assumed the split now assume it as 2-for-1, and their books change. An active run whose orders of today no longer match gets a message to cancel them; its next orders come on the next trading morning: #200001 Tq, #200003 Tq two.',
      HELD_EN,
    ].join('\n'))
    expect(renderSplitRecorded(v, 'ko')).toBe([
      AMENDED_KO,
      '분할을 가정하던 IB 런은 이제 2대 1(으)로 가정하며 장부가 바뀝니다. 오늘 보낸 주문이 더 이상 맞지 않는 활성 런은 주문을 취소하라는 메시지를 받으며, 다음 주문은 다음 거래일 아침에 나갑니다: #200001 Tq, #200003 Tq two.',
      HELD_KO,
    ].join('\n'))
  })
})

describe('renderSplitRecorded, MR and VR runs of G15', () => {
  const answered = [{ id: 9, name: 'Done' }]
  const differs = [
    { run: { id: 7, name: 'Mr' }, answered: '1-for-10', recorded: '1-for-8' },
    { run: { id: 100002, name: 'Vr' }, answered: '1-for-10 (2026-12-07)', recorded: '1-for-10 (2026-12-08)' },
  ]

  test('runs that answered keep their answer on one line, another ratio or day has one line for each run, after the IB and held lines', () => {
    expect(renderSplitRecorded(view({ answered }), 'en')).toBe([HEAD_EN, 'MR and VR runs that already answered it keep their answer: #9 Done.'].join('\n'))
    expect(renderSplitRecorded(view({ answered }), 'ko')).toBe([HEAD_KO, 'MR과 VR 런 중 이미 답한 런은 그 답을 유지합니다: #9 Done.'].join('\n'))
    expect(renderSplitRecorded(view({ answerDiffers: differs }), 'en')).toBe([
      HEAD_EN,
      '#7 Mr answered 1-for-10, the provider records 1-for-8. Your answer stands, and the app\'s orders go by it. If 1-for-8 is right, press Take back on the run\'s page, while it is still allowed, and answer again. Orders at the broker are yours to judge.',
      '#100002 Vr answered 1-for-10 (2026-12-07), the provider records 1-for-10 (2026-12-08). Your answer stands, and the app\'s orders go by it. If 1-for-10 (2026-12-08) is right, press Take back on the run\'s page, while it is still allowed, and answer again. Orders at the broker are yours to judge.',
    ].join('\n'))
    expect(renderSplitRecorded(view({ answerDiffers: differs }), 'ko')).toBe([
      HEAD_KO,
      '#7 Mr: 답변 1-for-10, 가격 제공처 기록 1-for-8. 답은 그대로이며, 앱의 주문은 그 답을 따릅니다. 1-for-8이(가) 맞으면 답 취소가 아직 가능한 동안 런 페이지에서 \'답 취소\'를 누르고 다시 답하세요. 증권사에 넣은 주문은 직접 판단하세요.',
      '#100002 Vr: 답변 1-for-10 (2026-12-07), 가격 제공처 기록 1-for-10 (2026-12-08). 답은 그대로이며, 앱의 주문은 그 답을 따릅니다. 1-for-10 (2026-12-08)이(가) 맞으면 답 취소가 아직 가능한 동안 런 페이지에서 \'답 취소\'를 누르고 다시 답하세요. 증권사에 넣은 주문은 직접 판단하세요.',
    ].join('\n'))

    const all = view({ ib: IB, held: OTHER, answered, answerDiffers: differs.slice(0, 1) })
    const lines = renderSplitRecorded(all, 'en').split('\n')
    expect(lines).toHaveLength(5)
    expect(lines[1]).toBe(IB_EN)
    expect(lines[2]).toBe(HELD_EN)
    expect(lines[3]).toStartWith('MR and VR runs that already answered it')
    expect(lines[4]).toBe('#7 Mr answered 1-for-10, the provider records 1-for-8. Your answer stands, and the app\'s orders go by it. If 1-for-8 is right, press Take back on the run\'s page, while it is still allowed, and answer again. Orders at the broker are yours to judge.')
    expect(renderSplitRecorded(view({ answerDiffers: differs.slice(0, 1) }), 'en')).not.toContain(NONE_EN)
    expect(renderSplitRecorded(view({ answered }), 'en')).not.toContain(NONE_EN)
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

test('the merged notice and the merge question of an owner\'s split and the provider\'s, in English and Korean', () => {
  const v = { ticker: 'TQQQ', num: 2, den: 1, ownerOn: '2026-12-03', providerOn: '2026-12-04' }
  expect(renderIbSplitMerged(v, 'en')).toBe('TQQQ: the 2-for-1 split you entered for 2026-12-03 is the provider\'s split of 2026-12-04. The answers moved to 2026-12-04 and your entry was removed.')
  expect(renderIbSplitMerged(v, 'ko')).toBe('TQQQ: 2026-12-03자로 직접 입력한 2대 1 분할은 가격 제공처가 보고한 2026-12-04의 분할과 같습니다. 답을 2026-12-04자로 옮기고 직접 입력한 분할은 삭제했습니다.')
  expect(renderIbSplitMergeAsk(v, 'en')).toBe('TQQQ: the provider reports a 2-for-1 split on 2026-12-04, and you entered one for 2026-12-03. Both count, and no orders go out for the runs on this ticker, until you decide on a run\'s page whether they are the same split.')
  expect(renderIbSplitMergeAsk(v, 'ko')).toBe('TQQQ: 가격 제공처가 2026-12-04에 2대 1 분할을 보고했고, 2026-12-03자로 직접 입력한 분할도 있습니다. 같은 분할인지 런 페이지에서 정할 때까지 두 분할이 모두 반영되고 이 종목의 런에는 주문이 나가지 않습니다.')
})
