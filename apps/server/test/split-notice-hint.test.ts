import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { HEAD, SPLIT, logged, setup } from './split-notice-fixture'

const ctx = { replacedOwner: false, refreshed: true, announce: true, alone: false, older: [], amendedFrom: null }
const HINT_EN = ' Answer on the run\'s page, or with "Split as assumed" under its next orders message.'
const HINT_KO = ' 런 페이지에서 답하거나, 다음 주문 메시지 아래의 "가정대로 분할" 버튼으로 답하세요.'
const HEAD_KO = 'TQQQ: 가격 제공처가 2026-12-08에 2대 1 분할을 보고했습니다. 저장된 가격을 새로 받았습니다.'

describe('the split notice: how to answer', () => {
  test('the IB line carries the answer hint; the runs-unknown fallback carries its line, en and ko', async () => {
    const ib = [{ id: 1, name: 'Tq', ticker: 'TQQQ', status: 'active' }]

    const en = setup({ ib })
    await en.notice(SPLIT, ctx)
    expect(en.sent).toEqual([['c1', `${HEAD}\nIB runs assume it until you answer: #1 Tq.${HINT_EN}`]])

    const ko = setup({ ib, lang: 'ko' })
    await ko.notice(SPLIT, ctx)
    expect(ko.sent).toEqual([['c1', `${HEAD_KO}\nIB 런은 답하기 전까지 분할을 가정합니다: #1 Tq.${HINT_KO}`]])

    const unknownEn = setup({ ib, failList: 'ib' })
    await logged(() => unknownEn.notice(SPLIT, ctx))
    expect(unknownEn.sent).toEqual([[
      'c1', `${HEAD}\nThe runs on this ticker could not be listed. An Infinite Buying run on it assumes the split until you answer it on the run's page.`,
    ]])
    expect(unknownEn.rows.map((r) => r.text)).toEqual(unknownEn.sent.map(([, text]) => text))

    const unknownKo = setup({ ib, failList: 'ib', lang: 'ko' })
    await logged(() => unknownKo.notice(SPLIT, ctx))
    expect(unknownKo.sent).toEqual([[
      'c1', `${HEAD_KO}\n이 종목의 런 목록을 읽지 못했습니다. 이 종목의 무한매수 런은 런 페이지에서 답하기 전까지 분할을 가정합니다.`,
    ]])
    expect(unknownKo.sent[0]![1]).toBe(`${HEAD_KO}\n${t('split-recorded-runs-unknown', 'ko')}`)
  })
})
