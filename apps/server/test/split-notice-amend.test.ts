import { describe, test, expect } from 'bun:test'
import { t, type MsgKey } from '@st/telegram/i18n'
import { setup, SPLIT, type Run } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'

// The provider now reports the split of 2026-12-08 as 3-for-1; it was recorded as 2-for-1.
const AMENDED = { ...SPLIT, numerator: 3, denominator: 1 }
const FROM = { numerator: 2, denominator: 1 }
const DAY = SPLIT.effectiveOn
const head = (key: MsgKey) => t(key, 'en', { ticker: 'TQQQ', num: 3, den: 1, date: DAY, oldNum: 2, oldDen: 1 })
const run = (id: number, name: string): Run => ({ id, name, ticker: 'TQQQ', status: 'active' })

describe('makeSplitNotice: a corrected ratio', () => {
  test('an amendment\u2019s head and its mismatch group', async () => {
    const s = setup({
      ib: [run(200001, 'Old ratio')],
      corrections: { 200001: [{ id: 1, kind: 'split', effectiveOn: DAY, ratioNum: 2, ratioDen: 1 }] },
    })
    await s.notice(AMENDED, ctxOf(false, { amendedFrom: FROM }))
    expect(s.sent).toEqual([['c1', [
      head('split-amended-head'),
      t('split-recorded-ib-mismatch', 'en', { list: '#200001 Old ratio (2-for-1)' }),
    ].join('\n')]])
    expect(head('split-amended-head')).toBe('TQQQ: the provider now reports the split of 2026-12-08 as 3-for-1; it was recorded as 2-for-1. The record and the stored prices were corrected.')
  })

  test('on an amendment a run with no answer is named by split-amended-ib, not split-recorded-ib; a run whose latest cycle began after the split is not', async () => {
    const s = setup({
      ib: [run(200001, 'Assuming'), run(200002, 'Answered none'), run(200003, 'New cycle'), run(200004, 'Also assuming')],
      corrections: { 200002: [{ id: 1, kind: 'none', effectiveOn: DAY }] },
      cycles: { 200001: '2026-12-01', 200003: '2026-12-09' },
    })
    await s.notice(AMENDED, ctxOf(false, { amendedFrom: FROM }))
    expect(s.sent[0]![1].split('\n')).toEqual([
      head('split-amended-head'),
      t('split-amended-ib', 'en', { num: 3, den: 1, list: '#200001 Assuming, #200004 Also assuming' }),
      t('split-recorded-ib-answered', 'en', { list: '#200002 Answered none' }),
    ])
    expect(s.sent[0]![1]).not.toContain('IB runs assume it until you answer')
  })

  test('an amendment with refreshed false uses split-amended-head-plain', async () => {
    const s = setup({ ib: [run(200001, 'Assuming')] })
    await s.notice(AMENDED, ctxOf(false, { amendedFrom: FROM, refreshed: false }))
    expect(s.sent[0]![1].split('\n')[0]).toBe(head('split-amended-head-plain'))
    expect(head('split-amended-head-plain')).toBe('TQQQ: the provider now reports the split of 2026-12-08 as 3-for-1; it was recorded as 2-for-1. The record was corrected; no stored price is dated before it.')
  })

  test('an amendment in Korean', async () => {
    const s = setup({ lang: 'ko', ib: [run(200001, 'Assuming')] })
    await s.notice(AMENDED, ctxOf(false, { amendedFrom: FROM }))
    expect(s.sent[0]![1].split('\n')).toEqual([
      'TQQQ: 가격 제공처가 이제 2026-12-08의 분할을 3대 1(으)로 보고합니다. 기록되어 있던 비율: 2대 1. 기록과 저장된 가격을 바로잡았습니다.',
      '분할을 가정하던 IB 런은 이제 3대 1(으)로 가정하며 장부가 바뀝니다. 오늘 주문을 보낸 활성 런은 주문이 바뀌었으면 대체 안내와 함께 다시 받습니다: #200001 Assuming.',
    ])
  })
})
