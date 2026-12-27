import { describe, expect, test } from 'bun:test'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { listed, setup } from './split-calendar-fixture'

const TOLD = 'Split calendar: AAA 2-for-1 on 2026-12-21.'

describe('the split calendar notice names the runs a split will hold', () => {
  test('an MR run and a VR run on the ticker are named as held on the split\'s day', async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent).toEqual([`${TOLD} Runs on this ticker: #1 A, #${t.vrId} Q. On 2026-12-21 #1 A, #${t.vrId} Q will be held until you answer the split question.`])
  })

  test('in Korean when the digest language is Korean', async () => {
    const t = await setup({ mr: 'AAA' })
    t.deps.digestLang = 'ko'
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent[0]).toContain('2026-12-21에 #1 A 런은 분할 질문에 답할 때까지 보류됩니다.')
  })

  test('a paused run is named too; a run created on the split\'s day or after is not', async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    await t.f.repos.runRepo.updateStatus(1, 'paused')
    t.f.vr.runs.find((r) => r.id === t.vrId)!.createdAt = '2026-12-21 09:00:00'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent[0]).toContain('On 2026-12-21 #1 A will be held until you answer the split question.')
  })

  test("the creation day is New York's: a run created the evening before is named, one created on the split's morning is not", async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    // 20:30 on December 20 and 09:00 on December 21 in New York
    ;(await t.f.repos.runRepo.get(1))!.createdAt = '2026-12-21 01:30:00'
    t.f.vr.runs.find((r) => r.id === t.vrId)!.createdAt = '2026-12-21 14:00:00'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent[0]).toContain('On 2026-12-21 #1 A will be held until you answer the split question.')
  })

  test('an entry dated on a weekend holds from its trading day: a run created on the Sunday is named, with Monday\'s date', async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.f.vr.runs.find((r) => r.id === t.vrId)!.createdAt = '2026-12-27 09:00:00'
    t.script.answer = [listed('AAA', '2026-12-26')]
    await t.run()
    expect(t.sent[0]).toContain(`On 2026-12-28 #1 A, #${t.vrId} Q will be held until you answer the split question.`)
  })

  test('a splitHoldFrom between a weekend entry\'s date and its trading day still holds', async () => {
    const t = await setup({ mr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-12-27'
    t.script.answer = [listed('AAA', '2026-12-26')]
    await t.run()
    expect(t.sent[0]).toContain('On 2026-12-28 #1 A will be held until you answer the split question.')
  })

  test('with no splitHoldFrom stored, or one after the split\'s day, no run is said to be held', async () => {
    const none = await setup({ mr: 'AAA' })
    none.script.answer = [listed('AAA', '2026-12-21')]
    await none.run()
    expect(none.sent).toEqual([`${TOLD} Runs on this ticker: #1 A.`])

    const late = await setup({ mr: 'AAA' })
    late.f.settings[SPLIT_HOLD_FROM] = '2026-12-22'
    late.script.answer = [listed('AAA', '2026-12-21')]
    await late.run()
    expect(late.sent).toEqual([`${TOLD} Runs on this ticker: #1 A.`])
  })

  test('a ticker with no MR or VR run says nothing of holds; an unreadable ratio names the held runs as a readable one does', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent).toEqual([`${TOLD} No active or paused run trades it.`])

    const unread = await setup({ mr: 'BBB' })
    unread.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    unread.script.answer = [listed('BBB', '2026-12-21', { numerator: null, denominator: null, ratioText: 'odd' })]
    await unread.run()
    expect(unread.sent[0]).toContain('whose ratio could not be read ("odd"). Runs on this ticker: #1 B. On 2026-12-21 #1 B will be held until you answer the split question.')

    const noStore = await setup({ mr: 'BBB' })
    noStore.script.answer = [listed('BBB', '2026-12-21', { numerator: null, denominator: null, ratioText: 'odd' })]
    await noStore.run()
    expect(noStore.sent[0]).not.toContain('will be held')
  })
})
