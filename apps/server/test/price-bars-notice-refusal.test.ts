import { describe, expect, test } from 'bun:test'
import { SPLIT_CALENDAR_REFUSAL, type RefusalState } from '../src/domain/split-calendar-refusal'
import { BAR_NOTICE_DAY } from '../src/wire/price-bars-notice'
import { WED, setup } from './split-decisions-notice-fixture'

const state = (over: Partial<RefusalState> = {}): string => JSON.stringify({
  token: 'abcdef012345', since: '2026-12-14T02:00:00.000Z', keys: ['AAA|2026-12-20'], listed: 12, missing: 7, askedAt: '2026-12-14T02:00:00.000Z', answer: null, answeredAt: null, ...over,
})

const REFUSED = 'The split calendar is refused since 2026-12-13: its list lacks 7 of the 12 upcoming splits it listed before. Nothing on the list is used until the splits are listed again or you accept the new list (the question of 2026-12-13, or the Settings page).'
const KEPT = 'The split calendar is still refused since 2026-12-13, as you chose: its list lacks 7 upcoming splits it listed before. Nothing on the list is used; to accept the new list, use the Settings page.'

describe('the daily candle message while the split calendar is refused', () => {
  test('an unanswered state gives bars-calendar-refused and no stale line, and makes the notice worth sending', async () => {
    const t = await setup({ owner: ['AAA'], readAt: null }) // never read: the stale line would say so
    await t.seed('AAA')
    t.f.settings[SPLIT_CALENDAR_REFUSAL] = state()
    await t.run()
    expect(t.sent).toEqual([REFUSED])
    expect(t.f.settings[BAR_NOTICE_DAY]).toBe(WED)
  })

  test('a read two days old is not stale-lined either: the refusal is why it is old', async () => {
    const t = await setup({ owner: ['AAA'], readAt: '2026-12-13T09:15:00.000Z' })
    await t.seed('AAA')
    t.f.settings[SPLIT_CALENDAR_REFUSAL] = state()
    await t.run()
    expect(t.sent).toEqual([REFUSED])
  })

  test('a kept state gives bars-calendar-kept; an accepted one not yet applied gives bars-calendar-refused', async () => {
    const kept = await setup({ owner: ['AAA'], readAt: null })
    await kept.seed('AAA')
    kept.f.settings[SPLIT_CALENDAR_REFUSAL] = state({ answer: 'keep', answeredAt: '2026-12-14T03:00:00.000Z' })
    await kept.run()
    expect(kept.sent).toEqual([KEPT])

    const accepted = await setup({ owner: ['AAA'], readAt: null })
    await accepted.seed('AAA')
    accepted.f.settings[SPLIT_CALENDAR_REFUSAL] = state({ answer: 'accept', answeredAt: '2026-12-14T03:00:00.000Z' })
    await accepted.run()
    expect(accepted.sent).toEqual([REFUSED])
  })

  test('the Korean lines carry the same numbers and the day', async () => {
    const t = await setup({ owner: ['AAA'], readAt: null, lang: 'ko' })
    await t.seed('AAA')
    t.f.settings[SPLIT_CALENDAR_REFUSAL] = state()
    await t.run()
    expect(t.sent).toEqual([
      '분할 일정 읽기를 거부하고 있습니다 (시작: 2026-12-13). 목록에서 이전 예정 분할이 빠졌습니다 (빠진 수: 7, 이전 목록: 12). 분할이 다시 올라오거나 새 목록을 받아들일 때까지 목록의 어떤 내용도 쓰지 않습니다 (질문 또는 설정 페이지).',
    ])
  })
})
