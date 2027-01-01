import { describe, expect, test } from 'bun:test'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { addIbRun } from './ib-day-fixture'
import { listed, setup } from './split-calendar-fixture'

const TOLD = 'Split calendar: AAA 2-for-1 on 2026-12-21.'

describe('the split calendar notice names the runs a split will pause', () => {
  test('an MR run and a VR run on the ticker are named as paused on the split\'s day', async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent).toEqual([`${TOLD} Runs on this ticker: #1 A, #${t.vrId} Q. On 2026-12-21 #1 A, #${t.vrId} Q will be paused until you answer or press Resume.`])
  })

  test('a paused run is named too; a run created on the split\'s day or after is not', async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    await t.f.repos.runRepo.updateStatus(1, 'paused')
    t.f.vr.runs.find((r) => r.id === t.vrId)!.createdAt = '2026-12-21 09:00:00'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent[0]).toContain('On 2026-12-21 #1 A will be paused until you answer or press Resume.')
  })

  test("the creation day is New York's: a run created the evening before is named, one created on the split's morning is not", async () => {
    const t = await setup({ mr: 'AAA', vr: 'AAA' })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    // 20:30 on December 20 and 09:00 on December 21 in New York
    ;(await t.f.repos.runRepo.get(1))!.createdAt = '2026-12-21 01:30:00'
    t.f.vr.runs.find((r) => r.id === t.vrId)!.createdAt = '2026-12-21 14:00:00'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent[0]).toContain('On 2026-12-21 #1 A will be paused until you answer or press Resume.')
  })

  test('an entry dated on a weekend pauses from its trading day, also with a splitHoldFrom between the two: a run created on the Sunday is named, with Monday\'s date', async () => {
    for (const holdFrom of ['2026-11-20', '2026-12-27']) {
      const t = await setup({ mr: 'AAA', vr: 'AAA' })
      t.f.settings[SPLIT_HOLD_FROM] = holdFrom
      t.f.vr.runs.find((r) => r.id === t.vrId)!.createdAt = '2026-12-27 09:00:00'
      t.script.answer = [listed('AAA', '2026-12-26')]
      await t.run()
      expect(t.sent[0], `hold from ${holdFrom}`).toContain(`On 2026-12-28 #1 A, #${t.vrId} Q will be paused until you answer or press Resume.`)
    }
  })

  test('with no splitHoldFrom stored, or one after the split\'s day, no run is said to be paused', async () => {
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

  test('a ticker with no MR or VR run says nothing of a pause; an unreadable ratio names the paused runs as a readable one does', async () => {
    const t = await setup({ owner: ['AAA'] })
    t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    t.script.answer = [listed('AAA', '2026-12-21')]
    await t.run()
    expect(t.sent).toEqual([`${TOLD} No active or paused run trades it.`])

    const unread = await setup({ mr: 'BBB' })
    unread.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    unread.script.answer = [listed('BBB', '2026-12-21', { numerator: null, denominator: null, ratioText: 'odd' })]
    await unread.run()
    expect(unread.sent[0]).toContain('whose ratio could not be read ("odd"). Runs on this ticker: #1 B. On 2026-12-21 #1 B will be paused until you answer or press Resume.')
  })

  test('an IB run is named by splitPauseFrom, not by splitHoldFrom', async () => {
    for (const [pauseFrom, named] of [['2026-11-20', true], ['2026-12-22', false], [undefined, false]] as const) {
      const t = await setup({ mr: 'AAA' })
      t.f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
      if (pauseFrom !== undefined) t.f.settings[SPLIT_PAUSE_FROM] = pauseFrom
      const ib = await addIbRun(t.f, 'AAA', 'Ib', '2026-12-14')
      t.script.answer = [listed('AAA', '2026-12-21')]
      await t.run()
      const list = named ? `#1 A, #${ib} Ib` : '#1 A'
      expect(t.sent[0], `pause from ${pauseFrom}`).toContain(`On 2026-12-21 ${list} will be paused until you answer or press Resume.`)
    }
  })
})
